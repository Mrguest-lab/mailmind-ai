import { disconnectMailbox, getSettings, mailClient } from "./accounts.ts";
import { answer } from "./ai/assistant.ts";
import type { ChatTurn } from "./ai/assistant.ts";
import { geminiModel, groqModel, askJson } from "./ai/client.ts";
import { configStatus, loadConfig, saveConfig, SERVICE_KEYS } from "./config.ts";
import type { Config, ServiceKey } from "./config.ts";
import { derivedSecret, encryptionReady } from "./crypto.ts";
import { demoBody } from "./demo.ts";
import type { Db, Filter, Row } from "./db/types.ts";
import { errorText, UserError } from "./http.ts";
import { createTemplates, registerTelegramWebhook, telegramBot, templateStatus, whatsappNumber, windowOpen } from "./notify/channels.ts";
import { maskAddress, normalPhone, startVerification } from "./notify/recipients.ts";
import { planReminders, sendOnce } from "./notify/reminders.ts";
import { syncAccount } from "./sync.ts";
import { analyzePending, measuredFrequency } from "./tick.ts";
import { DAY, dayKey, MINUTE, startOfDay, validClock, validTimezone } from "./time.ts";
import { CATEGORIES, PRIORITIES } from "./types.ts";
import type { Email, MailAccount, Notification, Recipient, Reminder, Settings, Task, User } from "./types.ts";

export interface ApiContext {
  db: Db;
  user: User;
  demo: boolean;
  appUrl: string;
}
export interface ApiRequest {
  method: string;
  path: string[];
  query: URLSearchParams;
  body: Record<string, unknown>;
}

const PAGE_SIZE = 25;
const DEMO_BLOCK = "This is the demo with sample data. Sign in to do this for real.";

// ---------- checking input ----------

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string => {
  if (typeof v !== "string" || !UUID.test(v)) throw new UserError("Not found", 404);
  return v;
};
const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== "string" || !v.trim()) throw new UserError(`${name} is required.`);
  return v.trim().slice(0, max);
};
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], name: string): T => {
  if (!allowed.includes(v as T)) throw new UserError(`${name} is not valid.`);
  return v as T;
};
const when = (v: unknown, name: string): string => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  if (Number.isNaN(t)) throw new UserError(`${name} is not a valid date.`);
  return new Date(t).toISOString();
};
const whole = (v: unknown, min: number, max: number, name: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new UserError(`${name} must be between ${min} and ${max}.`);
  return v;
};

const SETTING_CHECKS: { [K in Exclude<keyof Settings, "user_id">]: (v: unknown) => unknown } = (() => {
  const bool = (v: unknown) => {
    if (typeof v !== "boolean") throw new UserError("That setting must be on or off.");
    return v;
  };
  const clock = (v: unknown) => {
    if (!validClock(v)) throw new UserError("Time must look like 09:30.");
    return v;
  };
  return {
    timezone: (v) => {
      if (typeof v !== "string" || !validTimezone(v)) throw new UserError("Unknown time zone.");
      return v;
    },
    notify_enabled: bool,
    send_to: (v) => oneOf(v, ["default", "all"], "Recipients"),
    notify_categories: (v) => CATEGORIES.filter((c) => Array.isArray(v) && v.includes(c)),
    include_summary: bool,
    ai_language: (v) => oneOf(v, ["auto", "english", "hindi", "hinglish"], "Language"),
    urgent_enabled: bool,
    morning_enabled: bool,
    morning_time: clock,
    evening_enabled: bool,
    evening_time: clock,
    daily_tasks_enabled: bool,
    daily_tasks_time: clock,
    deadline_enabled: bool,
    deadline_lead_minutes: (v) => {
      if (!Array.isArray(v) || v.length > 6) throw new UserError("Choose up to 6 deadline reminders.");
      return [...new Set(v.map((x) => whole(x, 0, 10080, "Deadline reminder")))].sort((a, b) => b - a);
    },
    follow_up_enabled: bool,
    follow_up_hours: (v) => whole(v, 1, 336, "Follow-up hours"),
    repeat_hours: (v) => whole(v, 0, 72, "Repeat hours"),
    dnd_enabled: bool,
    dnd_start: clock,
    dnd_end: clock,
    dnd_allow_urgent: bool,
  };
})();

// ---------- what the browser may see ----------

const publicAccount = (a: MailAccount) => ({
  id: a.id, provider: a.provider, email: a.email, status: a.status, sync_enabled: a.sync_enabled,
  last_synced_at: a.last_synced_at, last_sync_error: a.last_sync_error,
});
const publicRecipient = (r: Recipient) => ({
  id: r.id, channel: r.channel, label: r.label, address: maskAddress(r.channel, r.address), status: r.status,
  is_default: r.is_default, enabled: r.enabled, consent_at: r.consent_at, window_open: r.channel === "telegram" || windowOpen(r),
});

// ---------- handlers ----------

async function owned<T>(ctx: ApiContext, table: string, id: unknown): Promise<T> {
  const row = await ctx.db.one<T>(table, [["id", "eq", uuid(id)], ["user_id", "eq", ctx.user.id]]);
  if (!row) throw new UserError("Not found", 404);
  return row;
}

async function accountFilter(ctx: ApiContext, q: URLSearchParams): Promise<string | null> {
  const id = q.get("account");
  return id ? (await owned<MailAccount>(ctx, "mail_accounts", id)).id : null;
}

async function dashboard(ctx: ApiContext, req: ApiRequest) {
  const { db, user } = ctx;
  const now = new Date();
  const tz = (await getSettings(db, user.id)).timezone;
  const account = await accountFilter(ctx, req.query);
  const mine: Filter[] = [["user_id", "eq", user.id]];
  const mail: Filter[] = account ? [...mine, ["account_id", "eq", account]] : mine;
  const DAYS = 14;
  const from = startOfDay(now, tz, 1 - DAYS).toISOString();

  const [total, unread, important, sent, recentMail, allTasks, upcomingMail] = await Promise.all([
    db.count("emails", mail),
    db.count("emails", [...mail, ["is_unread", "eq", true]]),
    db.count("emails", [...mail, ["priority", "eq", "high"]]),
    db.count("notifications", [...mine, ["status", "in", ["sent", "delivered", "read", "simulated"]]]),
    db.select<Email>("emails", { where: [...mail, ["received_at", "gte", from]], order: [["received_at", "desc"]] }),
    db.select<Task>("tasks", { where: mine }),
    db.select<Email>("emails", { where: [...mail, ["priority", "eq", "high"]], order: [["received_at", "desc"]], limit: 5 }),
  ]);
  let tasks = allTasks;
  if (account) {
    const ids = allTasks.flatMap((t) => (t.email_id ? [t.email_id] : []));
    const inAccount = new Set((ids.length ? await db.select<Email>("emails", { where: [...mail, ["id", "in", ids]] }) : []).map((e) => e.id));
    tasks = allTasks.filter((t) => !t.email_id || inAccount.has(t.email_id));
  }
  const today = +startOfDay(now, tz);
  const open = tasks.filter((t) => t.status === "pending");
  const deadlines = open.filter((t) => t.due_at && Date.parse(t.due_at) >= (t.due_has_time ? +now : today)).sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!));

  const days = Array.from({ length: DAYS }, (_, i) => dayKey(startOfDay(now, tz, i + 1 - DAYS), tz));
  const tally = (dates: (string | null)[]) => {
    const n = new Map<string, number>();
    for (const d of dates) if (d) n.set(dayKey(new Date(d), tz), (n.get(dayKey(new Date(d), tz)) ?? 0) + 1);
    return n;
  };
  const received = tally(recentMail.map((e) => e.received_at));
  const high = tally(recentMail.filter((e) => e.priority === "high").map((e) => e.received_at));
  const created = tally(tasks.map((t) => t.created_at));
  const completed = tally(tasks.map((t) => t.completed_at));
  return {
    cards: { total, unread, important, pending_tasks: open.length, upcoming_deadlines: deadlines.length, reminders_sent: sent },
    activity: days.map((day) => ({ day, received: received.get(day) ?? 0, important: high.get(day) ?? 0 })),
    completion: days.map((day) => ({ day, created: created.get(day) ?? 0, completed: completed.get(day) ?? 0 })),
    important: upcomingMail,
    deadlines: deadlines.slice(0, 5),
    waiting_analysis: await db.count("emails", [...mail, ["analysis_status", "eq", "pending"]]),
  };
}

async function listEmails(ctx: ApiContext, q: URLSearchParams) {
  const where: Filter[] = [["user_id", "eq", ctx.user.id]];
  const account = await accountFilter(ctx, q);
  if (account) where.push(["account_id", "eq", account]);
  if (q.get("unread") === "1") where.push(["is_unread", "eq", true]);
  if (q.get("waiting") === "1") where.push(["needs_reply", "eq", true], ["replied_at", "is", null]);
  if (q.get("priority")) where.push(["priority", "eq", oneOf(q.get("priority"), PRIORITIES, "Priority")]);
  if (q.get("category")) where.push(["categories", "overlaps", [oneOf(q.get("category"), CATEGORIES, "Category")]]);
  let or: Filter[] = [];
  const search = q.get("q")?.trim().slice(0, 100);
  if (search) or = [["subject", "ilike", search], ["from_name", "ilike", search], ["from_email", "ilike", search], ["summary", "ilike", search]];
  const page = Math.min(1000, Math.max(0, Math.trunc(Number(q.get("page")) || 0)));
  const rows = await ctx.db.select<Email>("emails", {
    where, or, order: [["received_at", "desc"], ["id", "asc"]], limit: PAGE_SIZE + 1, offset: page * PAGE_SIZE,
  });
  return { emails: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}

async function emailBody(ctx: ApiContext, e: Email): Promise<{ body: string | null; problem: string | null }> {
  if (ctx.demo) return { body: demoBody(e.provider_message_id), problem: null };
  try {
    const account = await owned<MailAccount>(ctx, "mail_accounts", e.account_id);
    return { body: (await (await mailClient(ctx.db, account)).body(e.provider_message_id)).slice(0, 50_000), problem: null };
  } catch (err) {
    return { body: null, problem: errorText(err) };
  }
}

async function sync(ctx: ApiContext) {
  if (ctx.demo) return { added: 0, analyzed: 0, problems: [DEMO_BLOCK] };
  const started = Date.now();
  const accounts = await ctx.db.select<MailAccount>("mail_accounts", {
    where: [["user_id", "eq", ctx.user.id], ["status", "eq", "active"], ["sync_enabled", "eq", true]],
  });
  if (!accounts.length) throw new UserError("Connect a Gmail or Outlook account first.", 409);
  const problems: string[] = [];
  let added = 0;
  await Promise.all(accounts.map(async (a) => {
    try {
      added += await syncAccount(ctx.db, a);
    } catch (e) {
      problems.push(`${a.email}: ${errorText(e)}`);
    }
  }));
  const ai = await analyzePending(ctx.db, await loadConfig(ctx.db), started + 40_000, 10, ctx.user.id);
  if (ai.problem) problems.push(ai.problem);
  await planReminders(ctx.db, ctx.user.id, await getSettings(ctx.db, ctx.user.id));
  return { added, analyzed: ai.done, problems };
}

async function tasks(ctx: ApiContext, req: ApiRequest) {
  const { db, user } = ctx;
  const id = req.path[1];
  const fields = (b: Row): Row => ({
    ...("title" in b ? { title: text(b.title, "Title", 200) } : {}),
    ...("priority" in b ? { priority: oneOf(b.priority, ["high", "medium", "low"], "Priority") } : {}),
    // A date typed by the user is a fact, not an AI guess.
    ...("due_at" in b ? { due_at: b.due_at ? when(b.due_at, "Due date") : null, due_has_time: Boolean(b.due_at), due_inferred: false } : {}),
  });
  if (req.method === "GET") {
    const all = await db.select<Task>("tasks", { where: [["user_id", "eq", user.id]], order: [["due_at", "asc"], ["created_at", "desc"]], limit: 500 });
    const ids = all.flatMap((t) => (t.email_id ? [t.email_id] : []));
    const emails = ids.length ? await db.select<Email>("emails", { where: [["user_id", "eq", user.id], ["id", "in", ids]] }) : [];
    const byId = new Map(emails.map((e) => [e.id, e]));
    const account = await accountFilter(ctx, req.query);
    return {
      tasks: all.filter((t) => !account || !t.email_id || byId.get(t.email_id)?.account_id === account).map((t) => {
        const e = t.email_id ? byId.get(t.email_id) : undefined;
        return { ...t, email: e ? { from: e.from_name || e.from_email, subject: e.subject, link: e.web_link } : null };
      }),
    };
  }
  if (req.method === "POST") return db.insert<Task>("tasks", { priority: "medium", ...fields({ title: undefined, ...req.body }), user_id: user.id, source: "manual" });
  const task = await owned<Task>(ctx, "tasks", id);
  if (req.method === "DELETE") {
    // An AI task is only marked done: deleting it would let the next analysis create it again.
    if (task.source === "ai") await db.update("tasks", [["id", "eq", task.id]], { status: "done", completed_at: new Date().toISOString() });
    else await db.remove("tasks", [["id", "eq", task.id]]);
    return { ok: true };
  }
  const patch = fields(req.body);
  if ("status" in req.body) {
    patch.status = oneOf(req.body.status, ["pending", "done"], "Status");
    patch.completed_at = patch.status === "done" ? new Date().toISOString() : null;
  }
  const [saved] = await db.update<Task>("tasks", [["id", "eq", task.id]], patch);
  if (saved.status === "done") {
    await db.update("reminders", [["task_id", "eq", task.id], ["status", "eq", "scheduled"]], { status: "done", status_reason: "Task completed" });
  }
  return saved;
}

async function reminders(ctx: ApiContext, req: ApiRequest) {
  const { db, user } = ctx;
  if (req.method === "GET") {
    const mine: Filter[] = [["user_id", "eq", user.id]];
    const [scheduled, past] = await Promise.all([
      db.select<Reminder>("reminders", { where: [...mine, ["status", "eq", "scheduled"]], order: [["due_at", "asc"]], limit: 200 }),
      db.select<Reminder>("reminders", { where: [...mine, ["status", "neq", "scheduled"]], order: [["due_at", "desc"]], limit: 50 }),
    ]);
    return { scheduled, past };
  }
  if (req.method === "POST") {
    const due = when(req.body.due_at, "Reminder time");
    if (Date.parse(due) < Date.now() - MINUTE) throw new UserError("Choose a time in the future.");
    const task = req.body.task_id ? await owned<Task>(ctx, "tasks", req.body.task_id) : null;
    const email = req.body.email_id ? await owned<Email>(ctx, "emails", req.body.email_id) : null;
    const recipient = req.body.recipient_id ? await owned<Recipient>(ctx, "recipients", req.body.recipient_id) : null;
    return db.insert<Reminder>("reminders", {
      user_id: user.id, kind: "custom", title: text(req.body.title, "Title", 200),
      note: typeof req.body.note === "string" ? req.body.note.trim().slice(0, 500) || null : null,
      due_at: due, task_id: task?.id ?? null, email_id: email?.id ?? task?.email_id ?? null, recipient_id: recipient?.id ?? null,
      repeat_minutes: req.body.repeat_minutes ? whole(req.body.repeat_minutes, 30, 43200, "Repeat interval (minutes)") : null,
      dedupe_key: `custom:${crypto.randomUUID()}`,
    });
  }
  const r = await owned<Reminder>(ctx, "reminders", req.path[1]);
  const save = async (patch: Row) => (await db.update<Reminder>("reminders", [["id", "eq", r.id]], patch))[0];
  if (req.method === "DELETE") return save({ status: "cancelled", status_reason: "Cancelled by you" });
  if (req.body.action === "done") {
    if (r.task_id) await db.update("tasks", [["id", "eq", r.task_id], ["status", "eq", "pending"]], { status: "done", completed_at: new Date().toISOString() });
    return save({ status: "done", status_reason: "Marked complete" });
  }
  if (req.body.action === "snooze") {
    const due = when(req.body.due_at, "Snooze time");
    if (Date.parse(due) <= Date.now()) throw new UserError("Choose a time in the future.");
    return save({ status: "scheduled", due_at: due, status_reason: "Snoozed" });
  }
  throw new UserError("Unknown action.");
}

async function recipients(ctx: ApiContext, req: ApiRequest) {
  const { db, user } = ctx;
  const mine: Filter[] = [["user_id", "eq", user.id]];
  if (req.method === "GET") {
    return { recipients: (await db.select<Recipient>("recipients", { where: mine, order: [["created_at", "asc"]] })).map(publicRecipient) };
  }
  if (req.method === "POST" && !req.path[1]) {
    if (ctx.demo) throw new UserError(DEMO_BLOCK, 403);
    const channel = oneOf(req.body.channel, ["whatsapp", "telegram"], "Channel");
    const label = text(req.body.label, "Name", 60);
    if ((await db.count("recipients", mine)) >= 10) throw new UserError("You can add up to 10 recipients.");
    const config = await loadConfig(db);
    const address = channel === "whatsapp" ? normalPhone(text(req.body.address, "WhatsApp number", 30)) : null;
    if (address && (await db.one("recipients", [...mine, ["channel", "eq", channel], ["address", "eq", address]]))) {
      throw new UserError("That number is already on your list.", 409);
    }
    if (channel === "whatsapp") await whatsappNumber(config); else await telegramBot(config); // Say now if the channel is not set up.
    const r = await db.insert<Recipient>("recipients", { user_id: user.id, channel, label, address });
    return { recipient: publicRecipient(r), verification: await startVerification(db, config, r) };
  }
  const r = await owned<Recipient>(ctx, "recipients", req.path[1]);
  if (req.method === "DELETE") {
    await db.remove("recipients", [["id", "eq", r.id]]);
    if (r.is_default) {
      const [next] = await db.select<Recipient>("recipients", { where: [...mine, ["status", "eq", "verified"]], order: [["created_at", "asc"]], limit: 1 });
      if (next) await db.update("recipients", [["id", "eq", next.id]], { is_default: true });
    }
    return { ok: true };
  }
  if (req.method === "PATCH") {
    const patch: Row = {};
    if ("label" in req.body) patch.label = text(req.body.label, "Name", 60);
    if (typeof req.body.enabled === "boolean") patch.enabled = req.body.enabled;
    if (req.body.is_default === true) {
      if (r.status !== "verified") throw new UserError("Verify this recipient first.", 409);
      await db.update("recipients", [...mine, ["is_default", "eq", true]], { is_default: false });
      patch.is_default = true;
    }
    if (!Object.keys(patch).length) throw new UserError("Nothing to change.");
    return publicRecipient((await db.update<Recipient>("recipients", [["id", "eq", r.id]], patch))[0]);
  }
  if (req.path[2] === "verify") {
    if (ctx.demo) throw new UserError(DEMO_BLOCK, 403);
    return { recipient: publicRecipient(r), verification: await startVerification(db, await loadConfig(db), r) };
  }
  if (req.path[2] === "test") {
    if (r.status !== "verified") throw new UserError("Verify this recipient first.", 409);
    const recent = await db.count("notifications", [...mine, ["kind", "eq", "test"], ["created_at", "gt", new Date(Date.now() - 10 * MINUTE).toISOString()]]);
    if (recent >= 5) throw new UserError("Too many test messages. Please wait a few minutes.", 429);
    const params = ["TEST MESSAGE", "MailMind AI", "Test notification", "Your reminders are set up correctly.", "Not mentioned", "Low", "Nothing to do.", `${ctx.appUrl}/dashboard`];
    const n = await sendOnce({ db, config: ctx.demo ? ({} as Config) : await loadConfig(db), appUrl: ctx.appUrl, simulate: ctx.demo }, r, {
      user_id: user.id, kind: "test", title: "Test message", dedupe_key: `test:${crypto.randomUUID()}`,
      payload: { template: "reminder", params, text: "🔔 *MailMind AI test message*\nYour reminders are set up correctly. ✅" },
    });
    return { status: n!.status, error: n!.error };
  }
  throw new UserError("Not found", 404);
}

async function accounts(ctx: ApiContext, req: ApiRequest) {
  if (req.method === "GET") {
    const rows = await ctx.db.select<MailAccount>("mail_accounts", { where: [["user_id", "eq", ctx.user.id]], order: [["created_at", "asc"]] });
    return { accounts: rows.map(publicAccount), frequency: await measuredFrequency(ctx.db) };
  }
  const a = await owned<MailAccount>(ctx, "mail_accounts", req.path[1]);
  if (req.method === "PATCH") {
    if (typeof req.body.sync_enabled !== "boolean") throw new UserError("Nothing to change.");
    return publicAccount((await ctx.db.update<MailAccount>("mail_accounts", [["id", "eq", a.id]], { sync_enabled: req.body.sync_enabled }))[0]);
  }
  if (req.method === "DELETE") {
    if (ctx.demo) throw new UserError(DEMO_BLOCK, 403);
    await disconnectMailbox(ctx.db, a, req.query.get("purge") === "1");
    return { ok: true };
  }
  throw new UserError("Not found", 404);
}

async function settings(ctx: ApiContext, req: ApiRequest) {
  if (req.method === "GET") return getSettings(ctx.db, ctx.user.id);
  const patch: Row = {};
  for (const [k, v] of Object.entries(req.body)) {
    const check = Object.hasOwn(SETTING_CHECKS, k) ? SETTING_CHECKS[k as keyof typeof SETTING_CHECKS] : undefined;
    if (!check) throw new UserError(`Unknown setting: ${k.slice(0, 40)}`);
    patch[k] = check(v);
  }
  if (!Object.keys(patch).length) throw new UserError("Nothing to change.");
  await getSettings(ctx.db, ctx.user.id); // Makes sure the row exists.
  return (await ctx.db.update<Settings>("user_settings", [["user_id", "eq", ctx.user.id]], patch))[0];
}

async function config(ctx: ApiContext, req: ApiRequest) {
  const owner = ctx.user.role === "owner" && !ctx.demo;
  if (req.method === "GET") {
    return {
      owner,
      status: ctx.demo ? {} : await configStatus(ctx.db),
      models: { gemini: geminiModel(), groq: groqModel() },
      urls: {
        google: `${ctx.appUrl}/api/auth/gmail/callback`,
        microsoft: `${ctx.appUrl}/api/auth/outlook/callback`,
        whatsapp: `${ctx.appUrl}/api/webhooks/whatsapp`,
        cron: `${ctx.appUrl}/api/cron/tick`,
      },
      whatsapp_verify_token: owner && encryptionReady() ? derivedSecret("whatsapp-verify") : null,
    };
  }
  if (!owner) throw new UserError(ctx.demo ? DEMO_BLOCK : "Only the app owner can change API settings.", 403);
  if (req.method === "PUT") {
    const key = oneOf<ServiceKey>(req.body.key, SERVICE_KEYS, "Key");
    const value = typeof req.body.value === "string" ? req.body.value.trim() : "";
    if (value.length > 1000) throw new UserError("That value is too long.");
    await saveConfig(ctx.db, key, value);
    return { ok: true };
  }
  const c = await loadConfig(ctx.db);
  switch (req.body.action) {
    case "test_gemini":
    case "test_groq": {
      const keys = { GEMINI_API_KEY: req.body.action === "test_gemini" ? c.GEMINI_API_KEY : "", GROQ_API_KEY: req.body.action === "test_groq" ? c.GROQ_API_KEY : "" };
      await askJson(keys, 'Reply with the JSON object {"ok": true} and nothing else.', "ping", (j) => (j.ok === true ? true : null));
      return { message: "Connected and answering." };
    }
    case "test_whatsapp": {
      const n = await whatsappNumber(c);
      return { message: `Connected to ${n.name || "WhatsApp"} (${n.display}).` };
    }
    case "templates": return { templates: await templateStatus(c) };
    case "create_templates": return { templates: await createTemplates(c) };
    case "setup_telegram": {
      const bot = await telegramBot(c);
      await registerTelegramWebhook(c, ctx.appUrl);
      return { message: `Connected to @${bot}.` };
    }
  }
  throw new UserError("Unknown action.");
}

const chatTimes = new Map<string, number[]>();

async function chat(ctx: ApiContext, req: ApiRequest) {
  const question = text(req.body.message, "Question", 1000);
  const times = (chatTimes.get(ctx.user.id) ?? []).filter((t) => t > Date.now() - MINUTE);
  if (times.length >= 15) throw new UserError("Too many questions at once. Please wait a minute.", 429);
  chatTimes.set(ctx.user.id, [...times, Date.now()]);
  const history: ChatTurn[] = (Array.isArray(req.body.history) ? req.body.history : []).slice(-6)
    .filter((h): h is ChatTurn => (h?.role === "user" || h?.role === "assistant") && typeof h.text === "string");
  const keys = ctx.demo ? { GEMINI_API_KEY: "", GROQ_API_KEY: "" } : await loadConfig(ctx.db);
  return answer(ctx.db, keys, ctx.user.id, await getSettings(ctx.db, ctx.user.id), question, history, await accountFilter(ctx, req.query));
}

/** Everything the signed-in pages do goes through here. Every query is limited to the signed-in user. */
export async function handleApi(ctx: ApiContext, req: ApiRequest): Promise<unknown> {
  const { db, user } = ctx;
  const [area, id, action] = req.path;
  const is = (method: string, depth: number) => req.method === method && req.path.length === depth;

  switch (area) {
    case "me": {
      if (is("GET", 1)) return { demo: ctx.demo, user: { email: user.email, name: user.name, role: user.role, created_at: user.created_at } };
      if (ctx.demo) throw new UserError(DEMO_BLOCK, 403);
      if (is("POST", 2) && id === "signout-everywhere") {
        await db.remove("sessions", [["user_id", "eq", user.id]]);
        return { ok: true };
      }
      if (is("DELETE", 1)) {
        for (const a of await db.select<MailAccount>("mail_accounts", { where: [["user_id", "eq", user.id]] })) await disconnectMailbox(db, a, true);
        await db.remove("users", [["id", "eq", user.id]]);
        return { ok: true };
      }
      break;
    }
    case "dashboard":
      if (is("GET", 1)) return dashboard(ctx, req);
      break;
    case "emails": {
      if (is("GET", 1)) return listEmails(ctx, req.query);
      if (is("GET", 2)) {
        const email = await owned<Email>(ctx, "emails", id);
        return { email, ...(await emailBody(ctx, email)) };
      }
      if (is("POST", 3) && action === "analyze") {
        if (ctx.demo) throw new UserError(DEMO_BLOCK, 403);
        const email = await owned<Email>(ctx, "emails", id);
        await db.update("emails", [["id", "eq", email.id]], { analysis_status: "pending", analysis_attempts: 0, next_analysis_at: null });
        return { ok: true };
      }
      break;
    }
    case "sync":
      if (is("POST", 1)) return sync(ctx);
      break;
    case "tasks":
      if (req.path.length === (req.method === "GET" || req.method === "POST" ? 1 : 2)) return tasks(ctx, req);
      break;
    case "reminders":
      if (req.path.length === (req.method === "GET" || req.method === "POST" ? 1 : 2)) return reminders(ctx, req);
      break;
    case "recipients":
      return recipients(ctx, req);
    case "accounts":
      return accounts(ctx, req);
    case "settings":
      if (is("GET", 1) || is("PATCH", 1)) return settings(ctx, req);
      break;
    case "config":
      if (is("GET", 1) || is("PUT", 1) || is("POST", 1)) return config(ctx, req);
      break;
    case "notifications":
      if (is("GET", 1)) {
        return { notifications: await db.select<Notification>("notifications", { where: [["user_id", "eq", user.id]], order: [["created_at", "desc"]], limit: 100 }) };
      }
      break;
    case "chat":
      if (is("POST", 1)) return chat(ctx, req);
      break;
  }
  throw new UserError("Not found", 404);
}
