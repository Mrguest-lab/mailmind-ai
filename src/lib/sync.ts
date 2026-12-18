import { mailClient } from "./accounts.ts";
import type { Db } from "./db/types.ts";
import { errorText } from "./http.ts";
import { DAY, HOUR } from "./time.ts";
import type { Email, MailAccount } from "./types.ts";

const FIRST_SYNC_DAYS = 7;
const MAX_PER_SYNC = 200;

/** Brings one mailbox up to date and returns how many new emails arrived. Running it twice adds nothing twice. */
export async function syncAccount(db: Db, account: MailAccount, now = new Date()): Promise<number> {
  try {
    const mail = await mailClient(db, account);
    const weekAgo = new Date(now.getTime() - FIRST_SYNC_DAYS * DAY);
    // Look back an hour before the last sync: providers can list a message a little late.
    const since = account.last_synced_at ? new Date(Date.parse(account.last_synced_at) - HOUR) : weekAgo;

    const recent = await db.select<Email>("emails", {
      where: [["account_id", "eq", account.id], ["received_at", "gte", new Date(Math.min(+since, +weekAgo)).toISOString()]],
    });
    const known = new Set(recent.map((e) => e.provider_message_id));

    const [messages, sent] = await Promise.all([mail.listNew(since, MAX_PER_SYNC, known), mail.listSent(since)]);
    const added = await db.insertIgnore<Email>(
      "emails",
      messages.map((m) => ({
        user_id: account.user_id,
        account_id: account.id,
        provider_message_id: m.id,
        thread_id: m.threadId,
        from_name: m.fromName,
        from_email: m.fromEmail,
        subject: m.subject.slice(0, 500),
        snippet: m.snippet.slice(0, 500),
        received_at: m.receivedAt.toISOString(),
        is_unread: m.isUnread,
        web_link: m.webLink,
        // Gmail already knows these are promotions: no need to spend the free AI quota on them.
        analysis_status: m.promotional ? "done" : "pending",
        priority: m.promotional ? "promotional" : null,
        ai_provider: m.promotional ? "gmail-label" : null,
        analyzed_at: m.promotional ? now.toISOString() : null,
      })),
      "account_id,provider_message_id",
    );

    await refreshUnread(db, account, await mail.unreadIds(weekAgo), recent.filter((e) => Date.parse(e.received_at) >= +weekAgo));
    for (const s of sent) await markReplied(db, account, s.threadId, s.sentAt);

    await db.update("mail_accounts", [["id", "eq", account.id]], { last_synced_at: now.toISOString(), last_sync_error: null });
    return added.length;
  } catch (e) {
    await db.update("mail_accounts", [["id", "eq", account.id]], { last_sync_error: errorText(e) });
    throw e;
  }
}

/** Emails read (or marked unread) in Gmail/Outlook since the last sync show the same here. */
async function refreshUnread(db: Db, account: MailAccount, unread: Set<string>, stored: Email[]) {
  for (const value of [true, false]) {
    const ids = stored.filter((e) => e.is_unread !== value && unread.has(e.provider_message_id) === value).map((e) => e.id);
    for (let i = 0; i < ids.length; i += 100) {
      await db.update("emails", [["account_id", "eq", account.id], ["id", "in", ids.slice(i, i + 100)]], { is_unread: value });
    }
  }
}

/** A reply sent from the mailbox closes "waiting for my response" and any follow-up task for that thread. */
async function markReplied(db: Db, account: MailAccount, threadId: string, sentAt: Date) {
  const answered = await db.update<Email>("emails", [
    ["account_id", "eq", account.id], ["thread_id", "eq", threadId], ["received_at", "lt", sentAt.toISOString()], ["replied_at", "is", null],
  ], { replied_at: sentAt.toISOString() });
  if (!answered.length) return;
  await db.update("tasks", [
    ["email_id", "in", answered.map((e) => e.id)], ["category", "eq", "follow_up"], ["status", "eq", "pending"],
  ], { status: "done", completed_at: sentAt.toISOString() });
}
