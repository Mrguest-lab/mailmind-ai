import { getSettings } from "./accounts.ts";
import { analyzeEmail } from "./ai/analyze.ts";
import { AiUnavailable } from "./ai/client.ts";
import { loadConfig } from "./config.ts";
import type { Config } from "./config.ts";
import type { Db, Filter } from "./db/types.ts";
import { errorText } from "./http.ts";
import { dispatchDue, planReminders, retryFailed } from "./notify/reminders.ts";
import { syncAccount } from "./sync.ts";
import { DAY, MINUTE } from "./time.ts";
import type { CronRun, Email, MailAccount, Settings } from "./types.ts";

const BUDGET = 45_000; // The hosting function is allowed 60 seconds.

async function lock(db: Db, name: string, ms: number): Promise<boolean> {
  const now = new Date();
  const expires_at = new Date(+now + ms).toISOString();
  if ((await db.insertIgnore("locks", [{ name, expires_at }], "name")).length) return true;
  return (await db.update("locks", [["name", "eq", name], ["expires_at", "lt", now.toISOString()]], { expires_at })).length > 0;
}
const unlock = (db: Db, name: string) => db.remove("locks", [["name", "eq", name]]);

/** Analyses waiting emails, newest first, until the time or the free AI quota runs out. */
export async function analyzePending(db: Db, config: Config, deadline: number, limit: number, userId?: string): Promise<{ done: number; problem: string | null }> {
  const now = new Date();
  const where: Filter[] = [["analysis_status", "eq", "pending"], ["received_at", "gte", new Date(+now - 14 * DAY).toISOString()]];
  if (userId) where.push(["user_id", "eq", userId]);
  const waiting = await db.select<Email>("emails", {
    where, or: [["next_analysis_at", "is", null], ["next_analysis_at", "lte", now.toISOString()]], order: [["received_at", "desc"]], limit,
  });
  // Without a key there is nothing to try, and the emails must not be made to wait for it later.
  if (waiting.length && !config.GEMINI_API_KEY && !config.GROQ_API_KEY) return { done: 0, problem: "No AI key is configured" };
  const accounts = new Map<string, MailAccount | null>();
  const settings = new Map<string, Settings>();
  let done = 0;
  for (const e of waiting) {
    if (Date.now() > deadline) break;
    if (!accounts.has(e.account_id)) accounts.set(e.account_id, await db.one<MailAccount>("mail_accounts", [["id", "eq", e.account_id]]));
    const account = accounts.get(e.account_id);
    if (account?.status !== "active") continue;
    if (!settings.has(e.user_id)) settings.set(e.user_id, await getSettings(db, e.user_id));
    try {
      if (await analyzeEmail(db, config, e, account, settings.get(e.user_id)!)) done++;
    } catch (err) {
      if (err instanceof AiUnavailable) return { done, problem: err.message };
      throw err;
    }
  }
  return { done, problem: null };
}

/** One scheduled run: sync every mailbox, analyse, plan and send. Safe to call as often as you like. */
export async function runTick(db: Db, source: string, appUrl: string): Promise<CronRun | { skipped: true }> {
  const started = Date.now();
  if (!(await lock(db, "tick", 2 * MINUTE))) return { skipped: true };
  const run = await db.insert<CronRun>("cron_runs", { source });
  const problems: string[] = [];
  const totals = { synced: 0, analyzed: 0, sent: 0 };
  try {
    const config = await loadConfig(db);
    const ctx = { db, config, appUrl };
    // Reminders already due go first, so a slow mailbox can never hold them up.
    totals.sent += (await retryFailed(ctx)) + (await dispatchDue(ctx));

    const accounts = await db.select<MailAccount>("mail_accounts", {
      where: [["status", "eq", "active"], ["sync_enabled", "eq", true]], order: [["last_synced_at", "asc"]],
    });
    accounts.sort((a, b) => Date.parse(a.last_synced_at ?? "1970-01-01") - Date.parse(b.last_synced_at ?? "1970-01-01"));
    for (const a of accounts) {
      if (Date.now() - started > BUDGET * 0.5) break; // The rest come first next time.
      try {
        totals.synced += await syncAccount(db, a);
      } catch (e) {
        problems.push(errorText(e));
      }
    }

    const ai = await analyzePending(db, config, started + BUDGET * 0.85, 12);
    totals.analyzed = ai.done;
    if (ai.problem) problems.push(ai.problem);

    for (const u of await db.select<{ id: string }>("users")) await planReminders(db, u.id, await getSettings(db, u.id));
    totals.sent += await dispatchDue(ctx);
    await db.remove("cron_runs", [["started_at", "lt", new Date(Date.now() - 7 * DAY).toISOString()]]);
  } catch (e) {
    problems.push(errorText(e));
  }
  const [finished] = await db.update<CronRun>("cron_runs", [["id", "eq", run.id]], {
    ...totals, finished_at: new Date().toISOString(), ok: problems.length === 0, error: problems.join("; ").slice(0, 500) || null,
  });
  await unlock(db, "tick");
  return finished;
}

/** How often the scheduler really runs, measured from its own log rather than promised. */
export async function measuredFrequency(db: Db): Promise<{ lastRun: CronRun | null; minutes: number | null }> {
  const runs = await db.select<CronRun>("cron_runs", { order: [["started_at", "desc"]], limit: 25 });
  const gaps = runs.slice(1).map((r, i) => (Date.parse(runs[i].started_at) - Date.parse(r.started_at)) / MINUTE).sort((a, b) => a - b);
  return { lastRun: runs[0] ?? null, minutes: gaps.length >= 2 ? Math.max(1, Math.round(gaps[Math.floor(gaps.length / 2)])) : null };
}
