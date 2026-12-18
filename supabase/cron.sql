-- Runs MailMind every 5 minutes, even when your browser is closed (free on Supabase).
-- Replace the two placeholders below, then run in Supabase → SQL Editor.
-- The secret is kept in Supabase Vault, not in the job text.

create extension if not exists pg_cron;
create extension if not exists pg_net;

delete from vault.secrets where name in ('mailmind_url', 'mailmind_cron_secret');
select vault.create_secret('https://YOUR-APP.vercel.app', 'mailmind_url');
select vault.create_secret('YOUR_CRON_SECRET', 'mailmind_cron_secret');

select cron.schedule('mailmind-tick', '*/5 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'mailmind_url') || '/api/cron/tick',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-cron-source', 'supabase',
      'authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mailmind_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$$);

-- Keep pg_cron's own log small.
select cron.schedule('mailmind-clean-cron-log', '15 2 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '7 days' $$);

-- To stop:  select cron.unschedule('mailmind-tick');
