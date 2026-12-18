import "./helpers.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MemoryDb } from "../src/lib/db/memory.ts";
import { PostgrestDb } from "../src/lib/db/postgrest.ts";
import type { Db } from "../src/lib/db/types.ts";
import { createDemo } from "../src/lib/demo.ts";
import type { Email, Notification, Reminder, Settings, Task, User } from "../src/lib/types.ts";

const realFetch = globalThis.fetch;

/** The same checks on both databases, so tests that use memory say something about Supabase. */
async function contract(db: Db) {
  globalThis.fetch = realFetch;
  const user = await db.insert<User>("users", { email: "a@x.example" });
  assert.deepEqual([user.role, user.name], ["member", null]);
  try {
    const s = await db.upsert<Settings>("user_settings", { user_id: user.id }, "user_id");
    const memory = await new MemoryDb().insert<Settings>("user_settings", { user_id: user.id });
    assert.deepEqual(s, memory, "defaults in schema.sql and memory.ts must match");
    assert.equal((await db.upsert<Settings>("user_settings", { user_id: user.id, morning_time: "07:00" }, "user_id")).morning_time, "07:00");

    const account = await db.insert<{ id: string }>("mail_accounts", { user_id: user.id, provider: "gmail", provider_account_id: "p", email: "a@x.example" });
    const mail = (id: string, p: object) => ({
      user_id: user.id, account_id: account.id, provider_message_id: id, thread_id: id, from_email: "c@x.example", web_link: "x",
      received_at: "2026-12-18T05:00:00.000Z", subject: "Hi", categories: [] as string[], priority: null as string | null, ...p,
    });
    const rows = [
      mail("1", { subject: 'Invoice "A", (50%) due', categories: ["payment", "invoice"], priority: "high" }),
      mail("2", { subject: "Lunch, maybe", received_at: "2026-12-17T05:00:00.000Z" }),
      mail("3", { subject: "नमस्ते", priority: "low" }),
    ];
    assert.equal((await db.insertIgnore("emails", rows, "account_id,provider_message_id")).length, 3);
    assert.equal((await db.insertIgnore("emails", [...rows, mail("4", {})], "account_id,provider_message_id")).length, 1);
    assert.deepEqual(await db.insertIgnore("emails", [], "account_id,provider_message_id"), []);

    const ids = async (q: object) => (await db.select<Email>("emails", { where: [["user_id", "eq", user.id]], order: [["provider_message_id", "asc"]], ...q })).map((e) => e.provider_message_id).join();
    const mine = ["user_id", "eq", user.id];
    assert.equal(await ids({}), "1,2,3,4");
    assert.equal(await ids({ where: [mine, ["categories", "overlaps", ["invoice", "order"]]] }), "1");
    assert.equal(await ids({ where: [mine, ["subject", "ilike", "INVOICE"]] }), "1");
    assert.equal(await ids({ where: [mine, ["subject", "ilike", "नमस्"]] }), "3");
    assert.equal(await ids({ or: [["subject", "ilike", '"A", ('], ["subject", "ilike", "lunch,"]] }), "1,2");
    assert.equal(await ids({ or: [["categories", "overlaps", ["payment"]], ["subject", "eq", "Lunch, maybe"]] }), "1,2");
    assert.equal(await ids({ where: [mine, ["priority", "is", null]] }), "2,4");
    assert.equal(await ids({ where: [mine, ["priority", "not_null"]] }), "1,3");
    assert.equal(await ids({ where: [mine, ["priority", "in", ["high", "low"]]] }), "1,3");
    assert.equal(await ids({ where: [mine, ["received_at", "lt", "2026-12-18T00:00:00.000Z"]] }), "2");
    assert.equal(await ids({ order: [["priority", "desc"], ["provider_message_id", "desc"]] }), "3,1,4,2", "empty values come last");
    assert.equal(await ids({ limit: 2, offset: 1 }), "2,3");
    assert.equal(await db.count("emails", [["user_id", "eq", user.id], ["is_unread", "eq", false]]), 4);
    assert.equal(await db.one("emails", [["id", "eq", randomUUID()]]), null);

    const first = (await db.one<Email>("emails", [["provider_message_id", "eq", "1"], ["user_id", "eq", user.id]]))!;
    assert.equal(first.subject, 'Invoice "A", (50%) due');
    const task = await db.insert<Task>("tasks", { user_id: user.id, email_id: first.id, title: "Pay" });
    assert.equal((await db.insertIgnore("tasks", [{ user_id: user.id, email_id: first.id, title: "Again" }], "email_id")).length, 0);
    const r = await db.insert<Reminder>("reminders", { user_id: user.id, task_id: task.id, kind: "custom", title: "x", due_at: "2026-12-18T05:00:00.000Z", dedupe_key: "k" });
    assert.deepEqual([r.status, r.sent_count, r.repeat_minutes], ["scheduled", 0, null]);
    const payload = { text: "a\n\"b\"", template: "reminder", params: ["1"] };
    const n = await db.insert<Notification>("notifications", { user_id: user.id, reminder_id: r.id, channel: "whatsapp", recipient_label: "x", kind: "custom", title: "x", payload, dedupe_key: randomUUID() });
    assert.deepEqual(n.payload, payload);
    assert.equal((await db.update("emails", [["id", "in", [first.id]]], { is_unread: true })).length, 1);

    await db.remove("mail_accounts", [["id", "eq", account.id]]);
    assert.equal(await db.count("emails", [["user_id", "eq", user.id]]), 0);
    assert.equal(await db.count("tasks", [["user_id", "eq", user.id]]), 0);
    assert.equal((await db.one<Notification>("notifications", [["id", "eq", n.id]]))!.reminder_id, null, "history outlives the reminder");
    await assert.rejects(db.remove("users", []));
    await assert.rejects(db.update("users", [], { name: "x" }));
  } finally {
    await db.remove("users", [["id", "eq", user.id]]);
  }
  assert.equal(await db.count("user_settings", [["user_id", "eq", user.id]]), 0);
}

test("database contract: memory", () => contract(new MemoryDb()));

const url = process.env.TEST_POSTGREST_URL;
test("database contract: real Postgres", { skip: !url }, () => contract(new PostgrestDb(url!, "", "")));

test("more than 1000 rows are read in pages", { skip: !url }, async () => {
  globalThis.fetch = realFetch;
  const db = new PostgrestDb(url!, "", "");
  const runs = Array.from({ length: 1500 }, (_, i) => ({ name: `row-${i}`, expires_at: "2026-01-01T00:00:00Z" }));
  await db.insertIgnore("locks", runs, "name");
  assert.equal((await db.select("locks", { where: [["name", "ilike", "row-"]], order: [["name", "asc"]] })).length, 1500);
  await db.remove("locks", [["name", "ilike", "row-"]]);
});

test("every column the code writes exists in schema.sql", async () => {
  const sql = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  const { db } = await createDemo();
  for (const [table, rows] of Object.entries(db.tables)) {
    const columns = sql.match(new RegExp(`create table if not exists ${table} \\(([\\s\\S]*?)\\n\\);`))?.[1];
    assert.ok(columns, table);
    for (const c of new Set(rows.flatMap(Object.keys))) assert.match(columns, new RegExp(`^  ${c} `, "m"), `${table}.${c}`);
  }
});
