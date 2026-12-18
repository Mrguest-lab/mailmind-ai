-- MailMind AI schema. Run once in Supabase → SQL Editor. Safe to run again.
-- Every table has row level security ON and no policies: the browser keys (anon/authenticated)
-- can read nothing. Only the server, with the secret/service_role key, gets through.

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text,
  picture text,
  role text not null default 'member' check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  provider text not null check (provider in ('gmail', 'outlook')),
  subject text not null,
  created_at timestamptz not null default now(),
  unique (provider, subject)
);

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists mail_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  provider text not null check (provider in ('gmail', 'outlook')),
  provider_account_id text not null,
  email text not null,
  status text not null default 'active' check (status in ('active', 'reauth_required', 'disconnected')),
  sync_enabled boolean not null default true,
  access_token_enc text,
  refresh_token_enc text,
  token_expires_at timestamptz,
  last_synced_at timestamptz,
  last_sync_error text,
  created_at timestamptz not null default now(),
  unique (user_id, provider, provider_account_id)
);

-- Message bodies are never stored; they are read live from Gmail/Outlook when needed.
create table if not exists emails (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  account_id uuid not null references mail_accounts on delete cascade,
  provider_message_id text not null,
  thread_id text not null,
  from_name text,
  from_email text not null,
  subject text not null default '',
  snippet text not null default '',
  received_at timestamptz not null,
  is_unread boolean not null default false,
  web_link text not null,
  analysis_status text not null default 'pending' check (analysis_status in ('pending', 'done', 'failed')),
  analysis_attempts int not null default 0,
  next_analysis_at timestamptz,
  priority text check (priority in ('high', 'medium', 'low', 'promotional', 'spam')),
  categories text[] not null default '{}',
  summary text,
  suggested_action text,
  deadline_at timestamptz,
  deadline_has_time boolean not null default false,
  deadline_inferred boolean not null default false,
  deadline_quote text,
  amount text,
  needs_reply boolean not null default false,
  replied_at timestamptz,
  ai_provider text,
  analyzed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (account_id, provider_message_id)
);
create index if not exists emails_user_received on emails (user_id, received_at desc);
create index if not exists emails_pending on emails (received_at desc) where analysis_status = 'pending';
create index if not exists emails_thread on emails (account_id, thread_id);

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  email_id uuid unique references emails on delete cascade,
  title text not null,
  category text,
  priority text not null default 'medium' check (priority in ('high', 'medium', 'low')),
  due_at timestamptz,
  due_has_time boolean not null default false,
  due_inferred boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'done')),
  source text not null default 'manual' check (source in ('ai', 'manual')),
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists tasks_user_status on tasks (user_id, status, due_at);

create table if not exists recipients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  channel text not null check (channel in ('whatsapp', 'telegram')),
  label text not null,
  address text,
  status text not null default 'pending' check (status in ('pending', 'verified', 'opted_out')),
  verify_code_hash text,
  verify_expires_at timestamptz,
  consent_at timestamptz,
  is_default boolean not null default false,
  enabled boolean not null default true,
  last_inbound_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, channel, address)
);
create index if not exists recipients_address on recipients (channel, address);

create table if not exists user_settings (
  user_id uuid primary key references users on delete cascade,
  timezone text not null default 'Asia/Kolkata',
  notify_enabled boolean not null default true,
  send_to text not null default 'default' check (send_to in ('default', 'all')),
  notify_categories text[] not null default '{important,client_requirement,payment,meeting,deadline,approval,follow_up,urgent_task,invoice,renewal}',
  include_summary boolean not null default true,
  ai_language text not null default 'auto' check (ai_language in ('auto', 'english', 'hindi', 'hinglish')),
  urgent_enabled boolean not null default true,
  morning_enabled boolean not null default true,
  morning_time text not null default '09:00',
  evening_enabled boolean not null default false,
  evening_time text not null default '19:00',
  daily_tasks_enabled boolean not null default false,
  daily_tasks_time text not null default '10:00',
  deadline_enabled boolean not null default true,
  deadline_lead_minutes int[] not null default '{1440,120}',
  follow_up_enabled boolean not null default true,
  follow_up_hours int not null default 24,
  repeat_hours int not null default 0,
  dnd_enabled boolean not null default true,
  dnd_start text not null default '22:00',
  dnd_end text not null default '08:00',
  dnd_allow_urgent boolean not null default false
);

create table if not exists reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  email_id uuid references emails on delete cascade,
  task_id uuid references tasks on delete cascade,
  recipient_id uuid references recipients on delete set null,
  kind text not null check (kind in ('urgent', 'deadline', 'follow_up', 'daily_tasks', 'morning_digest', 'evening_digest', 'custom')),
  title text not null,
  note text,
  due_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'sent', 'done', 'cancelled', 'skipped')),
  status_reason text,
  repeat_minutes int,
  last_sent_at timestamptz,
  sent_count int not null default 0,
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index if not exists reminders_due on reminders (due_at) where status = 'scheduled';

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  reminder_id uuid references reminders on delete set null,
  recipient_id uuid references recipients on delete set null,
  channel text not null,
  recipient_label text not null,
  kind text not null,
  title text not null,
  payload jsonb not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'delivered', 'read', 'retry', 'failed', 'simulated')),
  provider_message_id text,
  error text,
  attempts int not null default 0,
  next_attempt_at timestamptz,
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists notifications_user on notifications (user_id, created_at desc);
create index if not exists notifications_provider on notifications (provider_message_id);

create table if not exists app_config (
  key text primary key,
  value_enc text not null,
  updated_at timestamptz not null default now()
);

create table if not exists locks (
  name text primary key,
  expires_at timestamptz not null
);

create table if not exists cron_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  synced int not null default 0,
  analyzed int not null default 0,
  sent int not null default 0,
  error text
);
create index if not exists cron_runs_started on cron_runs (started_at desc);

do $$
declare t text;
begin
  foreach t in array array['users','identities','sessions','mail_accounts','emails','tasks','recipients',
    'user_settings','reminders','notifications','app_config','locks','cron_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
