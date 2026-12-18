import { geminiRoute, gmailMessage, gmailRoute, mockFetch, newDb, newMailbox, newRecipient, newUser, whatsappRoute } from "./helpers.ts";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { getSettings, signIn } from "../src/lib/accounts.ts";
import { answer, keywords } from "../src/lib/ai/assistant.ts";
import { askJson } from "../src/lib/ai/client.ts";
import { handleApi } from "../src/lib/api.ts";
import type { ApiContext } from "../src/lib/api.ts";
import { configStatus, cronAllowed, loadConfig, saveConfig } from "../src/lib/config.ts";
import { sha256 } from "../src/lib/crypto.ts";
import { createDemo } from "../src/lib/demo.ts";
import type { MemoryDb } from "../src/lib/db/memory.ts";
import { handleInbound, handleWhatsAppWebhook } from "../src/lib/notify/recipients.ts";
import { dispatchDue, planReminders, retryFailed } from "../src/lib/notify/reminders.ts";
import { syncAccount } from "../src/lib/sync.ts";
import { measuredFrequency, runTick } from "../src/lib/tick.ts";
import { atClock, DAY, HOUR, MINUTE } from "../src/lib/time.ts";
import type { CronRun, Email, MailAccount, Notification, Recipient, Reminder, Settings, Task, User } from "../src/lib/types.ts";

const IST = "Asia/Kolkata";
const APP = "https://app.example";
let db: MemoryDb;
let user: User;

beforeEach(async () => {
  db = newDb();
  user = await newUser(db);
  await saveConfig(db, "GEMINI_API_KEY", "gem-key");
  await saveConfig(db, "WHATSAPP_ACCESS_TOKEN", "wa-token");
  await saveConfig(db, "WHATSAPP_PHONE_NUMBER_ID", "555");
  // Tests must not depend on the hour they run at.
  await set({ dnd_enabled: false, morning_enabled: false });
});

const set = (p: Partial<Settings>) => db.update("user_settings", [["user_id", "eq", user.id]], p);
const settings = () => getSettings(db, user.id);
const all = <T>(table: string) => db.select<T>(table);
const api = (method: string, path: string, body: Record<string, unknown> = {}, ctx: Partial<ApiContext> = {}) => {
  const u = new URL(path, APP);
  return handleApi({ db, user, demo: false, appUrl: APP, ...ctx }, { method, path: u.pathname.slice(1).split("/"), query: u.searchParams, body }) as Promise<any>;
};
const ctx = async () => ({ db, config: await loadConfig(db), appUrl: APP });

const APPROVAL = {
  priority: "high", categories: ["approval"], summary: "Client wants approval.", suggested_action: "Approve it.",
  deadline: { date: "2099-01-01", time: null, quote: "never said" }, amount: null, needs_reply: true, task_title: "Approve design",
};

test("a full run: sync, analyse, plan, send once, and nothing twice", async () => {
  await newMailbox(db, user);
  await newRecipient(db, user);
  const inbox = [
    gmailMessage("m1", "Client <c@x.example>", "Approval", "Please approve the design", new Date(Date.now() - 10 * MINUTE)),
    gmailMessage("m2", "Shop <s@x.example>", "Sale", "Big sale", new Date(Date.now() - 20 * MINUTE), ["INBOX", "CATEGORY_PROMOTIONS"]),
  ];
  const calls = mockFetch(gmailRoute(inbox), geminiRoute(() => APPROVAL), whatsappRoute());

  const run = (await runTick(db, "test", APP)) as CronRun;
  assert.deepEqual([run.ok, run.synced, run.analyzed, run.sent, run.error], [true, 2, 1, 1, null]);
  const again = (await runTick(db, "test", APP)) as CronRun;
  assert.deepEqual([again.ok, again.synced, again.analyzed, again.sent], [true, 0, 0, 0]);

  const emails = await all<Email>("emails");
  assert.equal(emails.length, 2);
  assert.equal(emails.find((e) => e.provider_message_id === "m2")!.priority, "promotional");
  assert.equal(calls.filter((c) => c.url.includes("generativelanguage")).length, 1, "promotions must not use AI quota");
  assert.equal(emails.find((e) => e.provider_message_id === "m1")!.deadline_at, null, "an invented deadline must not survive");
  assert.equal((await all("tasks")).length, 1);

  const sends = calls.filter((c) => c.url.includes("graph.facebook.com"));
  assert.equal(sends.length, 1);
  const body = JSON.parse(sends[0].body);
  assert.equal(body.to, "919876543210");
  assert.match(body.text.body, /IMPORTANT EMAIL REMINDER[\s\S]*Client[\s\S]*Client wants approval\.[\s\S]*Not mentioned[\s\S]*High[\s\S]*mail\.google\.com/);
  assert.doesNotMatch(body.text.body, /Please approve the design/, "the email's own text must not be forwarded");
});

test("only one run at a time; a crashed run's lock expires", async () => {
  mockFetch();
  await db.insert("locks", { name: "tick", expires_at: new Date(Date.now() + MINUTE).toISOString() });
  assert.deepEqual(await runTick(db, "test", APP), { skipped: true });
  await db.update("locks", [["name", "eq", "tick"]], { expires_at: new Date(Date.now() - 1).toISOString() });
  assert.equal(((await runTick(db, "test", APP)) as CronRun).ok, true);
});

test("outside the 24-hour window WhatsApp gets the approved template, with clean values", async () => {
  await newRecipient(db, user, { last_inbound_at: new Date(Date.now() - 2 * DAY).toISOString() });
  const calls = mockFetch(whatsappRoute());
  await db.insert("reminders", { user_id: user.id, kind: "custom", title: "Call\nthe   bank", note: "Line one\n\n\tline two", due_at: new Date().toISOString(), dedupe_key: "c1" });
  assert.equal(await dispatchDue(await ctx()), 1);
  const m = JSON.parse(calls[0].body);
  assert.equal(m.template.name, "mailmind_reminder");
  const params: string[] = m.template.components[0].parameters.map((p: { text: string }) => p.text);
  assert.equal(params.length, 8);
  for (const p of params) assert.ok(p.length > 0 && !/[\n\t]| {2}/.test(p), JSON.stringify(p));
});

test("Do Not Disturb delays automatic reminders but not a time the user chose", async () => {
  await newRecipient(db, user);
  mockFetch(whatsappRoute());
  await set({ dnd_enabled: true });
  const night = atClock(new Date(), "23:30", IST);
  for (const kind of ["urgent", "custom"]) {
    await db.insert("reminders", { user_id: user.id, kind, title: kind, due_at: new Date(+night - MINUTE).toISOString(), dedupe_key: kind });
  }
  assert.equal(await dispatchDue(await ctx(), night), 1);
  const rows = await all<Reminder>("reminders");
  assert.equal(rows.find((r) => r.kind === "custom")!.status, "sent");
  const urgent = rows.find((r) => r.kind === "urgent")!;
  assert.equal(urgent.status, "scheduled");
  assert.equal(urgent.due_at, atClock(night, "08:00", IST, 1).toISOString());
  await set({ dnd_allow_urgent: true });
  await db.update("reminders", [["id", "eq", urgent.id]], { due_at: night.toISOString() });
  assert.equal(await dispatchDue(await ctx(), night), 1);
});

test("deadline reminders: planned once, replanned when the date moves, stopped when the task is done", async () => {
  await newRecipient(db, user);
  mockFetch(whatsappRoute());
  const now = new Date();
  const task = await api("POST", "/tasks", { title: "File GST", due_at: new Date(+now + 3 * DAY).toISOString() });
  await planReminders(db, user.id, await settings(), now);
  await planReminders(db, user.id, await settings(), now);
  let rows = await db.select<Reminder>("reminders", { order: [["due_at", "asc"]] });
  assert.deepEqual(rows.map((r) => Date.parse(r.due_at) - +now), [2 * DAY, 3 * DAY - 2 * HOUR]);

  await api("PATCH", `/tasks/${task.id}`, { due_at: new Date(+now + 5 * DAY).toISOString() });
  await planReminders(db, user.id, await settings(), now);
  const later = new Date(+now + 2 * DAY + MINUTE);
  assert.equal(await dispatchDue(await ctx(), later), 0);
  rows = await all<Reminder>("reminders");
  assert.equal(rows.filter((r) => r.status === "cancelled").length, 1);

  await api("PATCH", `/tasks/${task.id}`, { status: "done" });
  assert.equal((await db.select("reminders", { where: [["status", "eq", "scheduled"]] })).length, 0);
});

test("a deadline found late sends one reminder, not one per lead time; a date without a time waits for its day", async () => {
  const now = atClock(new Date(), "11:00", IST);
  await db.insert("tasks", { user_id: user.id, title: "Soon", due_at: new Date(+now + HOUR).toISOString(), due_has_time: true });
  await planReminders(db, user.id, await settings(), now);
  assert.equal((await all("reminders")).length, 1);

  const day = atClock(now, "00:00", IST, 2);
  const t = await db.insert<Task>("tasks", { user_id: user.id, title: "Date only", due_at: day.toISOString(), due_has_time: false });
  await set({ deadline_lead_minutes: [1440, 0] });
  await planReminders(db, user.id, await settings(), now);
  const mine = await db.select<Reminder>("reminders", { where: [["task_id", "eq", t.id]], order: [["due_at", "asc"]] });
  assert.deepEqual(mine.map((r) => r.due_at), [atClock(now, "10:00", IST, 1).toISOString(), atClock(now, "10:00", IST, 2).toISOString()]);
});

test("repeating reminders go on until marked complete", async () => {
  await newRecipient(db, user);
  mockFetch(whatsappRoute());
  const now = new Date();
  const r = await api("POST", "/reminders", { title: "Pay rent", due_at: new Date(+now + 1000).toISOString(), repeat_minutes: 60 });
  assert.equal(await dispatchDue(await ctx(), new Date(+now + 2000)), 1);
  assert.equal(await dispatchDue(await ctx(), new Date(+now + 3000)), 0);
  assert.equal(await dispatchDue(await ctx(), new Date(+now + 5 * HOUR)), 1, "missed repeats must not arrive in a burst");
  assert.equal(await dispatchDue(await ctx(), new Date(+now + 5 * HOUR)), 0);
  await api("PATCH", `/reminders/${r.id}`, { action: "done" });
  assert.equal(await dispatchDue(await ctx(), new Date(+now + 9 * HOUR)), 0);
});

test("snooze", async () => {
  await newRecipient(db, user);
  mockFetch(whatsappRoute());
  const r = await api("POST", "/reminders", { title: "Call", due_at: new Date(Date.now() + 100).toISOString() });
  const soon = new Date(Date.now() + 1000);
  await dispatchDue(await ctx(), soon);
  const until = new Date(Date.now() + HOUR).toISOString();
  await api("PATCH", `/reminders/${r.id}`, { action: "snooze", due_at: until });
  assert.equal(await dispatchDue(await ctx(), soon), 0);
  assert.equal(await dispatchDue(await ctx(), new Date(Date.now() + HOUR + 1000)), 1);
  await assert.rejects(api("PATCH", `/reminders/${r.id}`, { action: "snooze", due_at: "2020-01-01" }), /future/);
});

test("morning summary: once a day, in its window, and never when switched off", async () => {
  await set({ morning_enabled: true, morning_time: "09:00" });
  const s = await settings();
  const at = (c: string) => atClock(new Date(), c, IST);
  await planReminders(db, user.id, s, at("08:59"));
  assert.equal((await all("reminders")).length, 0);
  await planReminders(db, user.id, s, at("09:03"));
  await planReminders(db, user.id, s, at("11:00"));
  assert.equal((await all("reminders")).length, 1);
  await planReminders(db, user.id, s, new Date(+at("14:00") + DAY));
  assert.equal((await all("reminders")).length, 1, "five hours late is too late");
  await planReminders(db, user.id, { ...s, notify_enabled: false }, new Date(+at("09:30") + DAY));
  assert.equal((await all("reminders")).length, 1);
});

test("category choice and old mail", async () => {
  const box = await newMailbox(db, user);
  const mail = (id: string, p: Partial<Email>) => db.insert("emails", {
    user_id: user.id, account_id: box.id, provider_message_id: id, thread_id: id, from_email: "a@x.example", web_link: "https://x.example",
    received_at: new Date().toISOString(), analysis_status: "done", priority: "high", ...p,
  });
  await mail("order", { categories: ["order"] }); // Orders are off by default.
  await mail("old", { categories: ["payment"], received_at: new Date(Date.now() - 2 * DAY).toISOString() });
  await planReminders(db, user.id, await settings());
  assert.equal((await all("reminders")).length, 0);
  await mail("pay", { categories: ["order", "payment"] });
  await planReminders(db, user.id, await settings());
  assert.deepEqual((await all<Reminder>("reminders")).map((r) => r.kind), ["urgent"]);
});

test("failures: refusals are retried a few times, timeouts are not repeated", async () => {
  await newRecipient(db, user);
  const put = (k: string) => db.insert("reminders", { user_id: user.id, kind: "custom", title: k, due_at: new Date().toISOString(), dedupe_key: k });
  const calls = mockFetch(() => Response.json({ error: { code: 130429, message: "Rate limit hit" } }, { status: 429 }));
  await put("a");
  assert.equal(await dispatchDue(await ctx()), 0);
  let [n] = await all<Notification>("notifications");
  assert.deepEqual([n.status, n.error], ["retry", "WhatsApp: Rate limit hit"]);
  await retryFailed(await ctx(), new Date(Date.now() + HOUR));
  await retryFailed(await ctx(), new Date(Date.now() + 2 * HOUR));
  await retryFailed(await ctx(), new Date(Date.now() + 3 * HOUR));
  [n] = await all<Notification>("notifications");
  assert.deepEqual([n.status, calls.length], ["failed", 3]);

  globalThis.fetch = async () => { throw new Error("timeout"); };
  await put("b");
  await dispatchDue(await ctx());
  assert.equal((await db.select<Notification>("notifications", { where: [["title", "eq", "b"]] }))[0].status, "failed");
});

test("no verified recipient means nothing is sent", async () => {
  await newRecipient(db, user, { status: "pending" });
  const calls = mockFetch();
  await db.insert("reminders", { user_id: user.id, kind: "custom", title: "x", due_at: new Date().toISOString(), dedupe_key: "x" });
  assert.equal(await dispatchDue(await ctx()), 0);
  assert.equal(calls.length, 0);
  assert.equal((await all<Reminder>("reminders"))[0].status_reason, "No verified recipient");
});

test("a number is verified only by a message from that number; STOP opts out", async () => {
  mockFetch((c) => (c.method === "GET" ? { display_phone_number: "+1 555 010 0000" } : { messages: [{ id: "r" }] }));
  const made = await api("POST", "/recipients", { channel: "whatsapp", label: "Me", address: "+91 98765 43210" });
  assert.match(made.verification.link, /^https:\/\/wa\.me\/15550100000\?text=MAILMIND%20\d{6}$/);
  assert.equal(made.recipient.address, "+91 ••••• 3210");
  await assert.rejects(api("POST", "/recipients", { channel: "whatsapp", label: "Again", address: "+919876543210" }), /already/);
  await assert.rejects(api("POST", `/recipients/${made.recipient.id}/test`), /Verify/);

  const say = (from: string, text: string) => handleInbound(db, "whatsapp", from, text, null);
  assert.match((await say("+910000000001", `MAILMIND ${made.verification.code}`))!, /not valid/);
  assert.equal((await all<Recipient>("recipients"))[0].status, "pending");
  assert.match((await say("+919876543210", `mailmind ${made.verification.code}`))!, /Verified/);
  let [r] = await all<Recipient>("recipients");
  assert.deepEqual([r.status, r.is_default, r.verify_code_hash], ["verified", true, null]);
  assert.match((await say("+919876543210", `MAILMIND ${made.verification.code}`))!, /not valid/, "a code works once");
  assert.equal(await say("+919876543210", "hello"), null);

  await say("+919876543210", " Stop ");
  [r] = await all<Recipient>("recipients");
  assert.deepEqual([r.status, r.is_default], ["opted_out", false]);
});

test("expired codes fail, and Telegram links by its long code", async () => {
  const past = new Date(Date.now() - 1000).toISOString();
  await newRecipient(db, user, { status: "pending", verify_code_hash: sha256("123456"), verify_expires_at: past });
  assert.match((await handleInbound(db, "whatsapp", "+919876543210", "MAILMIND 123456", null))!, /expired/);
  const code = "abcdefghijklmnopqrstuv";
  await db.insert("recipients", { user_id: user.id, channel: "telegram", label: "TG", verify_code_hash: sha256(code), verify_expires_at: new Date(Date.now() + HOUR).toISOString() });
  assert.match((await handleInbound(db, "telegram", "42", `/start ${code}`, "A"))!, /Verified/);
  assert.equal((await db.one<Recipient>("recipients", [["channel", "eq", "telegram"]]))!.address, "42");
});

test("delivery receipts move forward only", async () => {
  await db.insert("notifications", { user_id: user.id, channel: "whatsapp", recipient_label: "x", kind: "test", title: "x", payload: {}, status: "sent", provider_message_id: "w1", dedupe_key: "d" });
  const hook = (status: string) => handleWhatsAppWebhook(db, {} as never, { entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "w1", status }] } }] }] });
  await hook("read");
  await hook("delivered");
  assert.equal((await all<Notification>("notifications"))[0].status, "read");
});

test("sync: read state, replies, and follow-up tasks closing themselves", async () => {
  const box = await newMailbox(db, user);
  const m = gmailMessage("m1", "C <c@x.example>", "Quote?", "Please reply", new Date(Date.now() - 5 * HOUR));
  mockFetch(gmailRoute([m]));
  assert.equal(await syncAccount(db, box), 1);
  const [e] = await all<Email>("emails");
  assert.equal(e.is_unread, true);
  await db.insert("tasks", { user_id: user.id, email_id: e.id, title: "Reply", category: "follow_up", source: "ai" });

  m.labelIds = ["INBOX"];
  mockFetch(gmailRoute([m], [{ id: "s1", threadId: "t-m1", internalDate: String(Date.now() - 10 * MINUTE) }]));
  assert.equal(await syncAccount(db, (await all<MailAccount>("mail_accounts"))[0]), 0);
  const [after] = await all<Email>("emails");
  assert.equal(after.is_unread, false);
  assert.ok(after.replied_at);
  assert.equal((await all<Task>("tasks"))[0].status, "done");
});

test("Outlook sync keeps the refresh token Microsoft rotates", async () => {
  const box = await newMailbox(db, user, "outlook");
  await db.update("mail_accounts", [["id", "eq", box.id]], { token_expires_at: new Date(0).toISOString() });
  const before = box.refresh_token_enc;
  const calls = mockFetch((c) => {
    if (c.url.includes("login.microsoftonline.com")) return { access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 };
    if (!c.url.startsWith("https://graph.microsoft.com/")) return undefined;
    if (c.url.includes("sentitems") || c.url.includes("isRead+eq+false")) return { value: [] };
    return { value: [{ id: "o1", conversationId: "c1", subject: "Hi", from: { emailAddress: { name: "Z", address: "Z@x.example" } }, receivedDateTime: new Date().toISOString(), bodyPreview: "x", isRead: true, webLink: "https://outlook.example/o1" }] };
  });
  assert.equal(await syncAccount(db, (await all<MailAccount>("mail_accounts"))[0]), 1);
  assert.equal(calls.at(-1)!.headers.get("authorization"), "Bearer access-2");
  assert.notEqual((await all<MailAccount>("mail_accounts"))[0].refresh_token_enc, before);
  assert.equal((await all<Email>("emails"))[0].from_email, "z@x.example");
});

test("expired access asks for a reconnect and never leaks a token", async () => {
  const box = await newMailbox(db, user);
  await db.update("mail_accounts", [["id", "eq", box.id]], { token_expires_at: new Date(0).toISOString() });
  mockFetch((c) => (c.url.includes("oauth2.googleapis.com") ? Response.json({ error: "invalid_grant", error_description: "Token revoked" }, { status: 400 }) : undefined));
  const run = (await runTick(db, "test", APP)) as CronRun;
  assert.equal(run.ok, false);
  const { accounts } = await api("GET", "/accounts");
  assert.equal(accounts[0].status, "reauth_required");
  assert.doesNotMatch(JSON.stringify([accounts, run]), /refresh-1|access-1|_enc|v1\./);
});

test("Groq takes over when Gemini fails, and unusable answers are not accepted", async () => {
  const keys = { GEMINI_API_KEY: "g", GROQ_API_KEY: "q" };
  const groq = (content: string) => (c: { url: string }) => (c.url.includes("api.groq.com") ? { choices: [{ message: { content } }] } : undefined);
  const down = (c: { url: string }) => (c.url.includes("generativelanguage") ? Response.json({ error: { code: 429, message: "quota" } }, { status: 429 }) : undefined);
  mockFetch(down, groq('```json\n{"ok":true}\n```'));
  assert.equal((await askJson(keys, "s", "u", (j) => (j.ok ? "yes" : null))).provider, "groq");
  mockFetch(down, groq("sorry"));
  await assert.rejects(askJson(keys, "s", "u", () => true), /quota.*unusable/);
});

test("without AI quota emails wait; they are never given a made-up analysis", async () => {
  await newMailbox(db, user);
  mockFetch(gmailRoute([gmailMessage("m1", "c@x.example", "Hi", "Hi", new Date())]), (c) => (c.url.includes("generativelanguage") ? Response.json({ error: { code: 429, message: "quota" } }, { status: 429 }) : undefined));
  await runTick(db, "test", APP);
  const [e] = await all<Email>("emails");
  assert.deepEqual([e.analysis_status, e.priority, e.summary], ["pending", null, null]);
  assert.ok(Date.parse(e.next_analysis_at!) > Date.now());
});

test("people cannot reach each other's data", async () => {
  const box = await newMailbox(db, user);
  const task = await api("POST", "/tasks", { title: "Mine" });
  const r = await newRecipient(db, user);
  const other = await newUser(db, "x@team.example");
  const as = { user: other };
  assert.deepEqual((await api("GET", "/tasks", {}, as)).tasks, []);
  for (const [m, p] of [["PATCH", `/tasks/${task.id}`], ["DELETE", `/tasks/${task.id}`], ["DELETE", `/accounts/${box.id}`], ["POST", `/recipients/${r.id}/test`], ["GET", `/emails?account=${box.id}`], ["GET", "/emails/not-a-uuid"]]) {
    await assert.rejects(api(m, p, { status: "done" }, as), /Not found/, `${m} ${p}`);
  }
  await assert.rejects(api("POST", "/reminders", { title: "x", due_at: "2099-01-01", task_id: task.id }, as), /Not found/);
  await assert.rejects(api("PUT", "/config", { key: "GEMINI_API_KEY", value: "x" }, as), /owner/);
});

test("saved keys are encrypted and never sent back", async () => {
  await api("PUT", "/config", { key: "GROQ_API_KEY", value: "very-secret" });
  assert.equal((await loadConfig(db)).GROQ_API_KEY, "very-secret");
  assert.doesNotMatch(JSON.stringify(await all("app_config")), /very-secret/);
  const shown = await api("GET", "/config");
  assert.equal(shown.status.GROQ_API_KEY, "saved");
  assert.doesNotMatch(JSON.stringify(shown), /very-secret|gem-key|wa-token/);
  await assert.rejects(api("PUT", "/config", { key: "SUPABASE_URL", value: "x" }), /not valid/);
});

test("settings are checked", async () => {
  const s = await api("PATCH", "/settings", { morning_time: "07:30", notify_categories: ["payment", "bogus"], deadline_lead_minutes: [60, 1440, 60] });
  assert.deepEqual([s.morning_time, s.notify_categories, s.deadline_lead_minutes], ["07:30", ["payment"], [1440, 60]]);
  for (const bad of [{ morning_time: "25:00" }, { user_id: "x" }, { constructor: 1 }, { timezone: "Mars/Base" }, { repeat_hours: -1 }, {}]) {
    await assert.rejects(api("PATCH", "/settings", bad), Error, JSON.stringify(bad));
  }
});

test("sign-in: refused when not allowed; the same person is not created twice", async () => {
  const p = { provider: "outlook" as const, subject: "t:o", email: "owner@shop.example", name: null, tenantId: "t" };
  await assert.rejects(signIn(db, { ...p, emailTrusted: false }), /MICROSOFT_ALLOWED_TENANTS/);
  await assert.rejects(signIn(db, { ...p, emailTrusted: true, email: "stranger@x.example" }), /allowed list/);
  assert.equal((await newUser(db)).id, user.id);
  assert.equal(user.role, "owner");
  assert.notEqual((await signIn(db, { ...p, emailTrusted: true })).id, user.id, "never merged by email");
});

test("the assistant links only to real emails and cannot be given others' records", async () => {
  const demo = await createDemo();
  const s = await getSettings(demo.db, demo.user.id);
  let prompt = "";
  mockFetch(geminiRoute((p) => { prompt = p; return { answer: "Two payments.", refs: ["E1", "E999", "https://evil.example"] }; }));
  const a = await answer(demo.db, { GEMINI_API_KEY: "k", GROQ_API_KEY: "" }, demo.user.id, s, "Show all pending payments", [], null);
  assert.deepEqual([a.by, a.text, a.sources.length], ["gemini", "Two payments.", 1]);
  assert.match(prompt, /Kiran Traders/);
  const none = await answer(demo.db, { GEMINI_API_KEY: "k", GROQ_API_KEY: "" }, user.id, s, "payments", [], null);
  assert.match(prompt, /EMAILS\nnone/);
  assert.equal(none.sources.length, 0);
});

test("the demo answers every example question without AI or network", async () => {
  const calls = mockFetch();
  const demo = await createDemo();
  const ask = (message: string, account = "") => api("POST", `/chat${account}`, { message }, { db: demo.db, user: demo.user, demo: true });
  for (const [q, expect] of [
    ["What are my important emails today?", /project approval|approval of the final design|nothing found/i],
    ["Which clients are waiting for my response?", /Meera Retail/],
    ["Show all pending payments.", /₹48,500/],
    ["What are my upcoming deadlines?", /Invoice KT-204/],
    ["Summarize today's emails.", /emails/i],
    ["Which tasks are pending?", /Pay invoice KT-204/],
    ["Show emails related to orders.", /OD-7781/],
    ["Which meetings are scheduled tomorrow?", /11:30 AM/],
    ["kal kaunsi meeting hai?", /11:30 AM/],
    ["Anything from Sana?", /सना/],
  ] as const) assert.match((await ask(q)).text, expect, q);
  const gmail = (await demo.db.one<MailAccount>("mail_accounts", [["provider", "eq", "gmail"]]))!;
  assert.doesNotMatch((await ask("Show all pending payments.", `?account=${gmail.id}`)).text, /48,500/, "one mailbox selected");
  assert.equal(calls.length, 0);
  assert.deepEqual(keywords("Show emails from Kiran Traders"), ["kiran", "traders"]);
});

test("every demo page loads, and nothing real can be changed from it", async () => {
  mockFetch();
  const demo = await createDemo();
  const c = { db: demo.db, user: demo.user, demo: true };
  const d = await api("GET", "/dashboard", {}, c);
  assert.equal(d.activity.length, 14);
  assert.ok(d.cards.total > 50 && d.cards.pending_tasks >= 5 && d.cards.upcoming_deadlines >= 2);
  assert.ok(d.activity.reduce((n: number, x: { received: number }) => n + x.received, 0) > 50);
  for (const p of ["/me", "/emails", "/emails?priority=high", "/emails?category=payment&q=kt-204", "/tasks", "/reminders", "/recipients", "/accounts", "/settings", "/config", "/notifications"]) await api("GET", p, {}, c);
  const { recipients } = await api("GET", "/recipients", {}, c);
  assert.equal((await api("POST", `/recipients/${recipients[0].id}/test`, {}, c)).status, "simulated");
  await assert.rejects(api("POST", "/recipients", { channel: "whatsapp", label: "x", address: "+919876543210" }, c), /demo/);
  await assert.rejects(api("PUT", "/config", { key: "GEMINI_API_KEY", value: "x" }, c), /demo/);
  const { emails } = await api("GET", "/emails", {}, c);
  assert.match((await api("GET", `/emails/${emails.find((e: Email) => e.subject === "Pending project approval").id}`, {}, c)).body, /final design/);
});

test("disconnecting forgets the tokens; purging removes the emails too", async () => {
  const box = await newMailbox(db, user);
  await db.insert("emails", { user_id: user.id, account_id: box.id, provider_message_id: "m", thread_id: "t", from_email: "a", web_link: "x", received_at: new Date().toISOString() });
  const calls = mockFetch((c) => (c.url.includes("/revoke") ? {} : undefined));
  await api("DELETE", `/accounts/${box.id}`);
  const [a] = await all<MailAccount>("mail_accounts");
  assert.deepEqual([a.status, a.refresh_token_enc, a.access_token_enc, calls.length], ["disconnected", null, null, 1]);
  assert.equal((await all("emails")).length, 1);
  await api("DELETE", `/accounts/${box.id}?purge=1`);
  assert.equal((await all("emails")).length, 0);
});

test("the sync frequency shown is the measured one", async () => {
  assert.equal((await measuredFrequency(db)).minutes, null);
  for (const m of [0, 5, 10, 70]) await db.insert("cron_runs", { source: "t", started_at: new Date(Date.now() - m * MINUTE).toISOString() });
  assert.equal((await measuredFrequency(db)).minutes, 5);
});

test("a busy mailbox is read again after a pause; real refusals are not repeated", async () => {
  const box = await newMailbox(db, user);
  const answer = gmailRoute([gmailMessage("m1", "a@x.example", "Hi", "Hello", new Date(Date.now() - MINUTE))]);
  let busy = 2;
  const quota = () => Response.json({ error: { code: 403, message: "Quota exceeded for quota metric 'Queries'" } }, { status: 403 });
  mockFetch((c) => (c.url.includes("/messages/m1") && busy-- > 0 ? quota() : undefined), answer);
  assert.equal(await syncAccount(db, box), 1);

  const calls = mockFetch(() => Response.json({ error: { code: 403, message: "Gmail API has not been used in project 1 before or it is disabled" } }, { status: 403 }));
  await assert.rejects(syncAccount(db, box), /disabled/);
  assert.equal(calls.length, 2, "one list for the inbox and one for sent mail, neither repeated");
  assert.match((await all<MailAccount>("mail_accounts"))[0].last_sync_error!, /disabled/);
});

test("a changed encryption key is explained, and connecting again repairs it", async () => {
  const box = await newMailbox(db, user);
  const old = process.env.ENCRYPTION_KEY;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  try {
    mockFetch(gmailRoute([]));
    await assert.rejects(syncAccount(db, box), /the encryption key was changed\)\. Please connect it again/);
    assert.equal(await syncAccount(db, await newMailbox(db, user)), 0);
    assert.equal((await all("mail_accounts")).length, 1);
  } finally {
    process.env.ENCRYPTION_KEY = old;
  }
});

test("without any AI key emails are not put off, so they start as soon as a key is saved", async () => {
  await newMailbox(db, user);
  await saveConfig(db, "GEMINI_API_KEY", "");
  mockFetch(gmailRoute([gmailMessage("m1", "a@x.example", "Hi", "Hello", new Date(Date.now() - MINUTE))]), geminiRoute(() => APPROVAL));
  const before = (await runTick(db, "test", APP)) as CronRun;
  assert.deepEqual([before.synced, before.analyzed, before.error], [1, 0, "No AI key is configured"]);
  await saveConfig(db, "GEMINI_API_KEY", "gem-key");
  assert.equal(((await runTick(db, "test", APP)) as CronRun).analyzed, 1);
});

test("at any hour, no sample email arrives after its own deadline", async () => {
  for (let h = 0; h < 24; h += 3) {
    const demo = await createDemo(new Date(Date.UTC(2026, 11, 18, h, 15)));
    for (const e of await demo.db.select<Email>("emails")) {
      if (e.deadline_at && e.deadline_has_time) assert.ok(e.received_at < e.deadline_at, `${e.subject} at ${h}:15 UTC`);
    }
  }
});

test("the scheduler is let in only with its own secret", async () => {
  const made = "a".repeat(64);
  const asks = (header: string | null) => cronAllowed(() => db, header);
  const env = { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET: process.env.CRON_SECRET };
  Object.assign(process.env, { SUPABASE_URL: "https://db.example", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_x" });
  delete process.env.CRON_SECRET;
  try {
    assert.equal(await asks(`Bearer ${made}`), false, "nothing is set up yet");
    assert.equal((await configStatus(db)).CRON_SECRET, "missing");
    await db.insert("app_config", { key: "CRON_SECRET_SHA256", value_enc: sha256(made) });
    assert.equal(await asks(`Bearer ${made}`), true);
    for (const wrong of [null, "", "Bearer ", "Bearer short", made, `Bearer ${"b".repeat(64)}`, `Bearer ${sha256(made)}`]) assert.equal(await asks(wrong), false, String(wrong));
    assert.equal((await configStatus(db)).CRON_SECRET, "saved");
    await loadConfig(db);

    process.env.CRON_SECRET = "from-the-hosting-page";
    assert.equal(await asks("Bearer from-the-hosting-page"), true);
    process.env.CRON_SECRET = "short";
    assert.equal(await asks("Bearer short"), false);
  } finally {
    for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});
