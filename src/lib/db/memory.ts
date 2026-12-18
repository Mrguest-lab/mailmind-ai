import { randomUUID } from "node:crypto";
import type { Db, Filter, Query, Row } from "./types.ts";

const now = () => new Date().toISOString();

/** Column defaults, mirroring supabase/schema.sql. The contract test runs the same suite on both. */
const DEFAULTS: Record<string, () => Row> = {
  users: () => ({ id: randomUUID(), name: null, picture: null, role: "member", created_at: now(), last_login_at: null }),
  identities: () => ({ id: randomUUID(), created_at: now() }),
  sessions: () => ({ id: randomUUID(), created_at: now() }),
  mail_accounts: () => ({
    id: randomUUID(), status: "active", sync_enabled: true, access_token_enc: null, refresh_token_enc: null,
    token_expires_at: null, last_synced_at: null, last_sync_error: null, created_at: now(),
  }),
  emails: () => ({
    id: randomUUID(), from_name: null, subject: "", snippet: "", is_unread: false, analysis_status: "pending",
    analysis_attempts: 0, next_analysis_at: null, priority: null, categories: [], summary: null, suggested_action: null,
    deadline_at: null, deadline_has_time: false, deadline_inferred: false, deadline_quote: null, amount: null,
    needs_reply: false, replied_at: null, ai_provider: null, analyzed_at: null, created_at: now(),
  }),
  tasks: () => ({
    id: randomUUID(), email_id: null, category: null, priority: "medium", due_at: null, due_has_time: false,
    due_inferred: false, status: "pending", source: "manual", completed_at: null, created_at: now(),
  }),
  recipients: () => ({
    id: randomUUID(), address: null, status: "pending", verify_code_hash: null, verify_expires_at: null,
    consent_at: null, is_default: false, enabled: true, last_inbound_at: null, created_at: now(),
  }),
  user_settings: () => ({
    timezone: "Asia/Kolkata", notify_enabled: true, send_to: "default",
    notify_categories: ["important", "client_requirement", "payment", "meeting", "deadline", "approval", "follow_up", "urgent_task", "invoice", "renewal"],
    include_summary: true, ai_language: "auto", urgent_enabled: true, morning_enabled: true, morning_time: "09:00",
    evening_enabled: false, evening_time: "19:00", daily_tasks_enabled: false, daily_tasks_time: "10:00",
    deadline_enabled: true, deadline_lead_minutes: [1440, 120], follow_up_enabled: true, follow_up_hours: 24,
    repeat_hours: 0, dnd_enabled: true, dnd_start: "22:00", dnd_end: "08:00", dnd_allow_urgent: false,
  }),
  reminders: () => ({
    id: randomUUID(), email_id: null, task_id: null, recipient_id: null, note: null, status: "scheduled",
    status_reason: null, repeat_minutes: null, last_sent_at: null, sent_count: 0, created_at: now(),
  }),
  notifications: () => ({
    id: randomUUID(), reminder_id: null, recipient_id: null, status: "sending", provider_message_id: null,
    error: null, attempts: 0, next_attempt_at: null, created_at: now(), sent_at: null,
  }),
  app_config: () => ({ updated_at: now() }),
  locks: () => ({}),
  cron_runs: () => ({
    id: randomUUID(), started_at: now(), finished_at: null, ok: null, synced: 0, analyzed: 0, sent: 0, error: null,
  }),
};

const CASCADE: Record<string, [table: string, column: string, action: "delete" | "null"][]> = {
  users: ["identities", "sessions", "mail_accounts", "emails", "tasks", "recipients", "user_settings", "reminders", "notifications"]
    .map((t) => [t, "user_id", "delete"]),
  mail_accounts: [["emails", "account_id", "delete"]],
  emails: [["tasks", "email_id", "delete"], ["reminders", "email_id", "delete"]],
  tasks: [["reminders", "task_id", "delete"]],
  reminders: [["notifications", "reminder_id", "null"]],
  recipients: [["notifications", "recipient_id", "null"], ["reminders", "recipient_id", "null"]],
};

function comparable(v: unknown): number | string {
  if (typeof v === "number") return v;
  const s = String(v);
  return /^\d{4}-\d\d-\d\dT/.test(s) ? Date.parse(s) : s;
}

function matches(row: Row, [col, op, value]: Filter): boolean {
  const v = row[col];
  switch (op) {
    case "is":
      return (v ?? null) === (value ?? null);
    case "not_null":
      return v !== null && v !== undefined;
    case "in":
      return (value as unknown[]).includes(v);
    case "ilike":
      return typeof v === "string" && v.toLowerCase().includes(String(value).replace(/[\\%_*]/g, " ").toLowerCase());
    case "overlaps":
      return Array.isArray(v) && (value as unknown[]).some((x) => v.includes(x));
  }
  if (v === null || v === undefined) return false;
  const a = comparable(v);
  const b = comparable(value);
  switch (op) {
    case "eq":
      return a === b;
    case "neq":
      return a !== b;
    case "gt":
      return a > b;
    case "gte":
      return a >= b;
    case "lt":
      return a < b;
    case "lte":
      return a <= b;
  }
}

export class MemoryDb implements Db {
  tables: Record<string, Row[]> = {};

  private rows(table: string): Row[] {
    if (!DEFAULTS[table]) throw new Error(`Unknown table ${table}`);
    return (this.tables[table] ??= []);
  }

  async select<T>(table: string, q: Query = {}): Promise<T[]> {
    const found = this.rows(table).filter(
      (r) => (q.where ?? []).every((f) => matches(r, f)) && (!q.or?.length || q.or.some((f) => matches(r, f))),
    );
    for (const [col, dir] of [...(q.order ?? [])].reverse()) {
      found.sort((x, y) => {
        const a = x[col] ?? null;
        const b = y[col] ?? null;
        if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
        const ca = comparable(a);
        const cb = comparable(b);
        return (ca < cb ? -1 : ca > cb ? 1 : 0) * (dir === "asc" ? 1 : -1);
      });
    }
    const start = q.offset ?? 0;
    return structuredClone(found.slice(start, start + (q.limit ?? Infinity))) as T[];
  }

  async one<T>(table: string, where: Filter[]): Promise<T | null> {
    return (await this.select<T>(table, { where, limit: 1 }))[0] ?? null;
  }

  async count(table: string, where: Filter[]): Promise<number> {
    return (await this.select(table, { where })).length;
  }

  async insert<T>(table: string, row: Row): Promise<T> {
    const full = { ...DEFAULTS[table]?.(), ...structuredClone(row) };
    this.rows(table).push(full);
    return structuredClone(full) as T;
  }

  private clash(table: string, row: Row, conflict: string): Row | undefined {
    const cols = conflict.split(",");
    if (cols.some((c) => row[c] === null || row[c] === undefined)) return undefined;
    return this.rows(table).find((r) => cols.every((c) => r[c] === row[c]));
  }

  async insertIgnore<T>(table: string, rows: Row[], conflict: string): Promise<T[]> {
    const out: T[] = [];
    for (const row of rows) if (!this.clash(table, row, conflict)) out.push(await this.insert<T>(table, row));
    return out;
  }

  async upsert<T>(table: string, row: Row, conflict: string): Promise<T> {
    const existing = this.clash(table, row, conflict);
    if (!existing) return this.insert<T>(table, row);
    Object.assign(existing, structuredClone(row));
    return structuredClone(existing) as T;
  }

  async update<T>(table: string, where: Filter[], patch: Row): Promise<T[]> {
    if (!where.length) throw new Error("update needs a filter");
    const hit = this.rows(table).filter((r) => where.every((f) => matches(r, f)));
    for (const r of hit) Object.assign(r, structuredClone(patch));
    return structuredClone(hit) as T[];
  }

  async remove(table: string, where: Filter[]): Promise<void> {
    if (!where.length) throw new Error("remove needs a filter");
    const gone = this.rows(table).filter((r) => where.every((f) => matches(r, f)));
    this.tables[table] = this.rows(table).filter((r) => !gone.includes(r));
    for (const r of gone) {
      for (const [child, col, action] of CASCADE[table] ?? []) {
        if (action === "delete") await this.remove(child, [[col, "eq", r.id]]);
        else await this.update(child, [[col, "eq", r.id]], { [col]: null });
      }
    }
  }
}
