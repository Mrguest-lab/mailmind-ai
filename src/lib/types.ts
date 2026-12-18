export type Provider = "gmail" | "outlook";
export type Priority = "high" | "medium" | "low" | "promotional" | "spam";
export type Channel = "whatsapp" | "telegram";

export const PRIORITIES: Priority[] = ["high", "medium", "low", "promotional", "spam"];

export const CATEGORIES = [
  "important",
  "client_requirement",
  "payment",
  "meeting",
  "deadline",
  "order",
  "approval",
  "follow_up",
  "urgent_task",
  "invoice",
  "renewal",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  important: "Important message",
  client_requirement: "Client requirement",
  payment: "Pending payment",
  meeting: "Meeting",
  deadline: "Project deadline",
  order: "Order update",
  approval: "Pending approval",
  follow_up: "Follow-up",
  urgent_task: "Urgent task",
  invoice: "Invoice / bill",
  renewal: "Subscription renewal",
};

export interface User {
  id: string;
  email: string;
  name: string | null;
  picture: string | null;
  role: "owner" | "member";
  created_at: string;
  last_login_at: string | null;
}

export interface MailAccount {
  id: string;
  user_id: string;
  provider: Provider;
  provider_account_id: string;
  email: string;
  status: "active" | "reauth_required" | "disconnected";
  sync_enabled: boolean;
  access_token_enc: string | null;
  refresh_token_enc: string | null;
  token_expires_at: string | null;
  last_synced_at: string | null;
  last_sync_error: string | null;
  created_at: string;
}

export interface Email {
  id: string;
  user_id: string;
  account_id: string;
  provider_message_id: string;
  thread_id: string;
  from_name: string | null;
  from_email: string;
  subject: string;
  snippet: string;
  received_at: string;
  is_unread: boolean;
  web_link: string;
  analysis_status: "pending" | "done" | "failed";
  analysis_attempts: number;
  next_analysis_at: string | null;
  priority: Priority | null;
  categories: Category[];
  summary: string | null;
  suggested_action: string | null;
  deadline_at: string | null;
  deadline_has_time: boolean;
  deadline_inferred: boolean;
  deadline_quote: string | null;
  amount: string | null;
  needs_reply: boolean;
  replied_at: string | null;
  ai_provider: string | null;
  analyzed_at: string | null;
  created_at: string;
}

export interface Task {
  id: string;
  user_id: string;
  email_id: string | null;
  title: string;
  category: Category | null;
  priority: "high" | "medium" | "low";
  due_at: string | null;
  due_has_time: boolean;
  due_inferred: boolean;
  status: "pending" | "done";
  source: "ai" | "manual";
  completed_at: string | null;
  created_at: string;
}

export interface Recipient {
  id: string;
  user_id: string;
  channel: Channel;
  label: string;
  address: string | null;
  status: "pending" | "verified" | "opted_out";
  verify_code_hash: string | null;
  verify_expires_at: string | null;
  consent_at: string | null;
  is_default: boolean;
  enabled: boolean;
  last_inbound_at: string | null;
  created_at: string;
}

export interface Settings {
  user_id: string;
  timezone: string;
  notify_enabled: boolean;
  send_to: "default" | "all";
  notify_categories: Category[];
  include_summary: boolean;
  ai_language: "auto" | "english" | "hindi" | "hinglish";
  urgent_enabled: boolean;
  morning_enabled: boolean;
  morning_time: string;
  evening_enabled: boolean;
  evening_time: string;
  daily_tasks_enabled: boolean;
  daily_tasks_time: string;
  deadline_enabled: boolean;
  deadline_lead_minutes: number[];
  follow_up_enabled: boolean;
  follow_up_hours: number;
  repeat_hours: number;
  dnd_enabled: boolean;
  dnd_start: string;
  dnd_end: string;
  dnd_allow_urgent: boolean;
}

export type ReminderKind =
  | "urgent"
  | "deadline"
  | "follow_up"
  | "daily_tasks"
  | "morning_digest"
  | "evening_digest"
  | "custom";

export interface Reminder {
  id: string;
  user_id: string;
  email_id: string | null;
  task_id: string | null;
  recipient_id: string | null;
  kind: ReminderKind;
  title: string;
  note: string | null;
  due_at: string;
  status: "scheduled" | "sent" | "done" | "cancelled" | "skipped";
  status_reason: string | null;
  repeat_minutes: number | null;
  last_sent_at: string | null;
  sent_count: number;
  dedupe_key: string;
  created_at: string;
}

/** What is sent: plain text inside WhatsApp's 24h window, otherwise an approved template. */
export interface MessagePayload {
  text: string;
  template: "reminder" | "digest";
  params: string[];
}

export interface Notification {
  id: string;
  user_id: string;
  reminder_id: string | null;
  recipient_id: string | null;
  channel: Channel;
  recipient_label: string;
  kind: ReminderKind | "test";
  title: string;
  payload: MessagePayload;
  status: "sending" | "sent" | "delivered" | "read" | "retry" | "failed" | "simulated";
  provider_message_id: string | null;
  error: string | null;
  attempts: number;
  next_attempt_at: string | null;
  dedupe_key: string;
  created_at: string;
  sent_at: string | null;
}

export interface CronRun {
  id: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  ok: boolean | null;
  synced: number;
  analyzed: number;
  sent: number;
  error: string | null;
}
