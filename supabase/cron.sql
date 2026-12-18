-- Runs MailMind every 5 minutes, even when your browser is closed (free on Supabase).
-- Put your app's address below, then run in Supabase → SQL Editor. Running it again is safe.
-- The secret is made here, stays in Supabase Vault, and the app only gets its SHA-256: there is nothing to copy.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  delete from vault.secrets where name in ('mailmind_url', 'mailmind_cron_secret');
  perform vault.create_secret('https://YOUR-APP.vercel.app', 'mailmind_url');
  perform vault.create_secret(secret, 'mailmind_cron_secret');
  insert into public.app_config (key, value_enc)
  values ('CRON_SECRET_SHA256', encode(sha256(convert_to(secret, 'UTF8')), 'hex'))
  on conflict (key) do update set value_enc = excluded.value_enc, updated_at = now();
end $$;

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
