import { getSettings } from "../accounts.ts";
import type { Config } from "../config.ts";
import type { Db, Filter, Row } from "../db/types.ts";
import { errorText, ServiceError } from "../http.ts";
import { atClock, DAY, dayKey, HOUR, MINUTE, quietUntil } from "../time.ts";
import type { Email, MessagePayload, Notification, Recipient, Reminder, Settings, Task } from "../types.ts";
import { deliver } from "./channels.ts";
import { digestMessage, reminderMessage } from "./format.ts";
import { maskAddress } from "./recipients.ts";

const MAX_SEND_ATTEMPTS = 3;
const DIGEST_LATE = 4 * HOUR; // A digest may go out this late (the fallback cron is not punctual), then waits for tomorrow.
const PLAN_AHEAD = 8 * DAY;

/** For a deadline without a clock time, reminders count back from 10 in the morning of that day. */
const anchor = (t: Task, tz: string) => (t.due_has_time ? new Date(t.due_at!) : atClock(new Date(t.due_at!), "10:00", tz));
const passed = (t: Task, now: Date) => +now > Date.parse(t.due_at!) + (t.due_has_time ? 0 : DAY);
const deadlinePrefix = (t: Task) => `deadline:${t.id}:${Date.parse(t.due_at!)}:`;

const wanted = (e: Email, s: Settings) => !e.categories.length || e.categories.some((c) => s.notify_categories.includes(c));

/**
 * Works out which reminders should exist. It runs on every tick and is safe to repeat:
 * each reminder has a key that can exist only once per user.
 */
export async function planReminders(db: Db, userId: string, s: Settings, now = new Date()): Promise<void> {
  if (!s.notify_enabled) return;
  const rows: Row[] = [];
  const add = (r: Partial<Reminder> & Pick<Reminder, "kind" | "title" | "due_at" | "dedupe_key">) =>
    // PostgREST needs every row of a bulk insert to have the same columns.
    rows.push({ email_id: null, task_id: null, repeat_minutes: null, user_id: userId, ...r });
  const repeat = s.repeat_hours > 0 ? s.repeat_hours * 60 : null;
  const iso = (ms: number) => new Date(ms).toISOString();

  const recent = await db.select<Email>("emails", {
    where: [["user_id", "eq", userId], ["analysis_status", "eq", "done"], ["priority", "in", ["high", "medium", "low"]],
      ["received_at", "gte", iso(+now - 4 * DAY - s.follow_up_hours * HOUR)]],
  });
  const tasks = await db.select<Task>("tasks", { where: [["user_id", "eq", userId], ["status", "eq", "pending"]] });
  const taskOf = new Map(tasks.filter((t) => t.email_id).map((t) => [t.email_id!, t]));

  for (const e of recent) {
    if (!wanted(e, s)) continue;
    // Only fresh mail: connecting a mailbox must not set off a burst about last week.
    if (s.urgent_enabled && e.priority === "high" && !e.replied_at && Date.parse(e.received_at) > +now - DAY) {
      add({ kind: "urgent", email_id: e.id, task_id: taskOf.get(e.id)?.id ?? null, title: e.subject || "Important email", due_at: now.toISOString(), repeat_minutes: repeat, dedupe_key: `urgent:${e.id}` });
    }
    if (s.follow_up_enabled && e.needs_reply && !e.replied_at) {
      const at = Date.parse(e.received_at) + s.follow_up_hours * HOUR;
      if (at > +now - DAY) add({ kind: "follow_up", email_id: e.id, title: `Reply to ${e.from_name || e.from_email}`, due_at: iso(at), dedupe_key: `follow_up:${e.id}` });
    }
  }

  if (s.deadline_enabled) {
    const emailIds = tasks.flatMap((t) => (t.due_at && t.email_id ? [t.email_id] : []));
    const emails = new Map((emailIds.length ? await db.select<Email>("emails", { where: [["id", "in", emailIds]] }) : []).map((e) => [e.id, e]));
    for (const t of tasks) {
      const email = t.email_id ? emails.get(t.email_id) : undefined;
      if (!t.due_at || passed(t, now) || (email && !wanted(email, s))) continue;
      const times = s.deadline_lead_minutes.map((lead) => ({ lead, at: +anchor(t, s.timezone) - lead * MINUTE }));
      const due = times.filter((x) => x.at <= +now).sort((a, b) => b.at - a.at).slice(0, 1); // Several already passed: one message is enough.
      const ahead = times.filter((x) => x.at > +now && x.at < +now + PLAN_AHEAD);
      for (const x of [...due, ...ahead]) {
        add({ kind: "deadline", email_id: t.email_id, task_id: t.id, title: t.title, due_at: iso(Math.max(x.at, +now)), repeat_minutes: repeat, dedupe_key: deadlinePrefix(t) + x.lead });
      }
    }
  }

  const daily = [
    ["morning_digest", s.morning_enabled, s.morning_time, "Morning email summary"],
    ["evening_digest", s.evening_enabled, s.evening_time, "Evening email summary"],
    ["daily_tasks", s.daily_tasks_enabled && tasks.length > 0, s.daily_tasks_time, "Pending tasks"],
  ] as const;
  for (const [kind, on, clock, title] of daily) {
    const at = +atClock(now, clock, s.timezone);
    if (on && +now >= at && +now < at + DIGEST_LATE) add({ kind, title, due_at: now.toISOString(), dedupe_key: `${kind}:${dayKey(now, s.timezone)}` });
  }

  await db.insertIgnore("reminders", rows, "user_id,dedupe_key");
}

async function digestPayload(db: Db, r: Reminder, s: Settings, appUrl: string, now: Date): Promise<MessagePayload> {
  const mine: Filter[] = [["user_id", "eq", r.user_id]];
  const since = new Date(+now - (r.kind === "evening_digest" ? 12 : 24) * HOUR).toISOString();
  const [received, important, waiting, tasks] = await Promise.all([
    db.count("emails", [...mine, ["received_at", "gte", since]]),
    db.select<Email>("emails", { where: [...mine, ["received_at", "gte", since], ["priority", "eq", "high"]], order: [["received_at", "desc"]] }),
    db.count("emails", [...mine, ["needs_reply", "eq", true], ["replied_at", "is", null], ["received_at", "gte", new Date(+now - 14 * DAY).toISOString()]]),
    db.select<Task>("tasks", { where: [...mine, ["status", "eq", "pending"]], order: [["due_at", "asc"], ["created_at", "asc"]] }),
  ]);
  return digestMessage(r.kind as "morning_digest", { received, important, waiting, tasks, openTasks: tasks.length }, s, appUrl, now);
}

export interface SendContext {
  db: Db;
  config: Config;
  appUrl: string;
  /** The demo records messages as "simulated" and never contacts WhatsApp or Telegram. */
  simulate?: boolean;
}

/** Sends one message at most once. The unique key is written before sending, so a second run cannot repeat it. */
export async function sendOnce(
  ctx: SendContext, r: Recipient, n: Pick<Notification, "user_id" | "kind" | "title" | "payload" | "dedupe_key"> & { reminder_id?: string | null },
): Promise<Notification | null> {
  const [row] = await ctx.db.insertIgnore<Notification>("notifications", [{
    ...n, recipient_id: r.id, channel: r.channel, recipient_label: `${r.label} (${maskAddress(r.channel, r.address)})`,
  }], "dedupe_key");
  return row ? attempt(ctx, r, row) : null;
}

async function attempt(ctx: SendContext, r: Recipient, n: Notification): Promise<Notification> {
  const attempts = n.attempts + 1;
  const save = async (patch: Row) => (await ctx.db.update<Notification>("notifications", [["id", "eq", n.id]], { attempts, ...patch }))[0];
  if (ctx.simulate) return save({ status: "simulated", sent_at: new Date().toISOString() });
  try {
    const id = await deliver(ctx.config, r, n.payload);
    return await save({ status: "sent", provider_message_id: id || null, error: null, sent_at: new Date().toISOString(), next_attempt_at: null });
  } catch (e) {
    // After a timeout the message may have gone out. Trying again could send it twice, so only clear refusals are retried.
    const again = e instanceof ServiceError && e.transient && e.status !== 0 && attempts < MAX_SEND_ATTEMPTS;
    return save({
      status: again ? "retry" : "failed", error: errorText(e),
      next_attempt_at: again ? new Date(Date.now() + attempts * 5 * MINUTE).toISOString() : null,
    });
  }
}

export async function retryFailed(ctx: SendContext, now = new Date()): Promise<number> {
  const due = await ctx.db.select<Notification>("notifications", { where: [["status", "eq", "retry"], ["next_attempt_at", "lte", now.toISOString()]], limit: 20 });
  let sent = 0;
  for (const n of due) {
    const r = n.recipient_id ? await ctx.db.one<Recipient>("recipients", [["id", "eq", n.recipient_id]]) : null;
    if (!r || r.status !== "verified" || !r.enabled) {
      await ctx.db.update("notifications", [["id", "eq", n.id]], { status: "failed", next_attempt_at: null });
    } else if ((await attempt(ctx, r, n)).status === "sent") sent++;
  }
  // A send that never reported back (the server stopped mid-way) is closed, not repeated.
  await ctx.db.update("notifications", [["status", "eq", "sending"], ["created_at", "lt", new Date(+now - 10 * MINUTE).toISOString()]],
    { status: "failed", error: "Interrupted while sending; not repeated, to avoid a duplicate" });
  return sent;
}

async function targets(db: Db, r: Reminder, s: Settings): Promise<Recipient[]> {
  const ready: Filter[] = [["user_id", "eq", r.user_id], ["status", "eq", "verified"], ["enabled", "eq", true]];
  if (r.recipient_id) return db.select<Recipient>("recipients", { where: [...ready, ["id", "eq", r.recipient_id]] });
  return db.select<Recipient>("recipients", { where: s.send_to === "all" ? ready : [...ready, ["is_default", "eq", true]] });
}

/** Sends everything that is due. Returns how many messages went out. */
export async function dispatchDue(ctx: SendContext, now = new Date(), limit = 50): Promise<number> {
  const { db } = ctx;
  const due = await db.select<Reminder>("reminders", {
    where: [["status", "eq", "scheduled"], ["due_at", "lte", now.toISOString()]], order: [["due_at", "asc"]], limit,
  });
  const settings = new Map<string, Settings>();
  let sent = 0;

  for (const r of due) {
    const close = (status: Reminder["status"], why: string | null = null) =>
      db.update("reminders", [["id", "eq", r.id]], { status, status_reason: why });
    const s = settings.get(r.user_id) ?? (await getSettings(db, r.user_id));
    settings.set(r.user_id, s);

    if (!s.notify_enabled) {
      await close("skipped", "Notifications are off");
      continue;
    }
    const email = r.email_id ? await db.one<Email>("emails", [["id", "eq", r.email_id]]) : null;
    const task = r.task_id ? await db.one<Task>("tasks", [["id", "eq", r.task_id]]) : null;
    if (task?.status === "done") {
      await close("done", "Task completed");
      continue;
    }
    if (email?.replied_at && (r.kind === "follow_up" || r.kind === "urgent")) {
      await close("done", "You already replied");
      continue;
    }
    if (r.kind === "deadline" && (!task?.due_at || !r.dedupe_key.startsWith(deadlinePrefix(task)))) {
      await close("cancelled", "The deadline changed");
      continue;
    }
    // A time you picked yourself is always respected, even in Do Not Disturb hours.
    const quiet = s.dnd_enabled && r.kind !== "custom" && !(r.kind === "urgent" && s.dnd_allow_urgent)
      ? quietUntil(now, s.dnd_start, s.dnd_end, s.timezone) : null;
    if (quiet) {
      await db.update("reminders", [["id", "eq", r.id]], { due_at: quiet.toISOString() });
      continue;
    }
    if (r.kind !== "custom" && +now - Date.parse(r.due_at) > DAY) {
      await close("skipped", "More than a day late");
      continue;
    }
    const to = await targets(db, r, s);
    if (!to.length) {
      await close("skipped", "No verified recipient");
      continue;
    }

    const payload = ["morning_digest", "evening_digest", "daily_tasks"].includes(r.kind)
      ? await digestPayload(db, r, s, ctx.appUrl, now)
      : reminderMessage(r, email, task, s, ctx.appUrl, now);
    for (const recipient of to) {
      const n = await sendOnce(ctx, recipient, {
        user_id: r.user_id, reminder_id: r.id, kind: r.kind, title: r.title, payload,
        dedupe_key: `${r.id}:${Date.parse(r.due_at)}:${recipient.id}`,
      });
      if (n?.status === "sent" || n?.status === "simulated") sent++;
    }
    const step = (r.repeat_minutes ?? 0) * MINUTE;
    const missed = step ? Math.floor((+now - Date.parse(r.due_at)) / step) + 1 : 0;
    await db.update("reminders", [["id", "eq", r.id]], {
      last_sent_at: now.toISOString(),
      sent_count: r.sent_count + 1,
      ...(step ? { due_at: new Date(Date.parse(r.due_at) + missed * step).toISOString() } : { status: "sent", status_reason: null }),
    });
  }
  return sent;
}
