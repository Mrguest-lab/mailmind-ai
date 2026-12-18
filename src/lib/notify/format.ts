import { formatWhen } from "../time.ts";
import type { Email, MessagePayload, Reminder, Settings, Task } from "../types.ts";

/** WhatsApp rejects template values with line breaks, tabs, or more than four spaces in a row. */
export const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t || "-";
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const HEADINGS: Record<Reminder["kind"], string> = {
  urgent: "IMPORTANT EMAIL REMINDER",
  deadline: "DEADLINE REMINDER",
  follow_up: "FOLLOW-UP REMINDER",
  custom: "REMINDER",
  daily_tasks: "PENDING TASKS",
  morning_digest: "MORNING EMAIL SUMMARY",
  evening_digest: "EVENING EMAIL SUMMARY",
};

/** Only sender, subject and the AI summary leave the app. The email's own text is never forwarded. */
export function reminderMessage(r: Reminder, email: Email | null, task: Task | null, s: Settings, appUrl: string, now: Date): MessagePayload {
  const dueAt = task?.due_at ?? email?.deadline_at ?? null;
  const hasTime = task?.due_at ? task.due_has_time : email?.deadline_has_time ?? false;
  const inferred = task?.due_at ? task.due_inferred : email?.deadline_inferred ?? false;
  const values = [
    HEADINGS[r.kind],
    oneLine(email ? email.from_name || email.from_email : "MailMind AI", 80),
    oneLine(email?.subject || task?.title || r.title, 150),
    oneLine(s.include_summary ? r.note || email?.summary || task?.title || r.title : "Hidden by your privacy setting", 350),
    dueAt ? `${formatWhen(dueAt, hasTime, s.timezone, now)}${inferred ? " (AI-inferred)" : ""}` : "Not mentioned",
    cap(task?.priority ?? email?.priority ?? "medium"),
    oneLine((s.include_summary && email?.suggested_action) || (r.kind === "follow_up" ? "Send a reply." : "Open and review."), 200),
    email?.web_link || `${appUrl}/tasks`,
  ];
  return {
    template: "reminder",
    params: values,
    text: REMINDER_BODY.replace(/\{\{(\d)\}\}/g, (_, n: string) => values[Number(n) - 1]),
  };
}

// The exact template bodies submitted to Meta. WhatsApp does not allow a variable at the very start or end.
export const REMINDER_BODY = `🔔 *{{1}}*
📩 *From:* {{2}}
📌 *Subject:* {{3}}
📝 *Summary:* {{4}}
📅 *Deadline:* {{5}}
⚠️ *Priority:* {{6}}
✅ *Suggested Action:* {{7}}
🔗 *Open Email:* {{8}}

Sent by MailMind AI. Reply STOP to opt out.`;

export const DIGEST_BODY = `🔔 *{{1}}*
📊 {{2}}
📌 {{3}}
🔗 *Dashboard:* {{4}}

Sent by MailMind AI. Reply STOP to opt out.`;

export interface DigestData {
  received: number;
  important: Email[];
  waiting: number;
  tasks: Task[];
  openTasks: number;
}

export function digestMessage(kind: "morning_digest" | "evening_digest" | "daily_tasks", d: DigestData, s: Settings, appUrl: string, now: Date): MessagePayload {
  const items = kind === "daily_tasks"
    ? d.tasks.map((t) => `${t.title}${t.due_at ? ` (${formatWhen(t.due_at, t.due_has_time, s.timezone, now)}${t.due_inferred ? ", AI-inferred" : ""})` : ""}`)
    : d.important.map((e) => `${e.from_name || e.from_email}: ${e.subject}`);
  const top = items.slice(0, 5).map((i) => oneLine(i, 110));
  const stats = kind === "daily_tasks"
    ? `${d.openTasks} pending task${d.openTasks === 1 ? "" : "s"}`
    : `${d.received} new emails, ${d.important.length} high priority, ${d.waiting} waiting for your reply, ${d.openTasks} pending tasks`;
  const empty = kind === "daily_tasks" ? "Nothing pending" : "No high-priority emails";
  const link = `${appUrl}/dashboard`;
  return {
    template: "digest",
    params: [HEADINGS[kind], stats, top.length ? oneLine(top.join(" • "), 600) : empty, link],
    text: `🔔 *${HEADINGS[kind]}*\n📊 ${stats}\n\n${top.length ? top.map((t) => `📌 ${t}`).join("\n") : empty}\n\n🔗 *Dashboard:* ${link}`,
  };
}
