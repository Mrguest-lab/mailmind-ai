# MailMind AI

Reads your Gmail or Outlook, finds what needs you, and reminds you on WhatsApp (or Telegram).

- Sign in with Google or Microsoft and choose which mailboxes to use: Gmail, Outlook, or several of both.
- AI summary, priority, suggested action and deadline for each email, in English, Hindi and Hinglish.
- A deadline is kept only if the words that state it are really in the email. Dates worked out from words like "tomorrow" are labelled **AI-inferred**.
- Reminders for urgent mail, deadlines, follow-ups, morning and evening summaries, and your own times, with snooze, repeat and Do Not Disturb.
- Read-only: the app cannot send, change or delete mail. Email text is never stored.

**Try it first:** open the app and choose *Look around with sample data*. It needs no keys.

## Set up

You need free accounts on Vercel, Supabase, Google Cloud and Google AI Studio. For Outlook, also Microsoft Entra. For WhatsApp, a Meta developer account.

### 1. Database (Supabase)

1. Create a project.
2. SQL Editor → paste all of [`supabase/schema.sql`](supabase/schema.sql) → Run.
3. Project Settings → API Keys: note the project URL and the **secret** key.

### 2. Encryption key (optional)

Saved mailbox access and API keys are encrypted. Without `ENCRYPTION_KEY`, MailMind derives the key from the Supabase secret key, so there is nothing to do. For a key that is independent of Supabase, run this in PowerShell and set the result as `ENCRYPTION_KEY` before connecting a mailbox.

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
```

If you change the key in use (`ENCRYPTION_KEY`, or else the Supabase secret key), every mailbox must be reconnected and keys saved in the app entered again.

### 3. Google (for Gmail)

1. [Google Cloud Console](https://console.cloud.google.com/) → new project → enable the **Gmail API**.
2. OAuth consent screen:
   - Google Workspace address (your own domain): choose **Internal**. No review, and access does not expire.
   - Ordinary gmail.com address: choose **External** and add yourself as a test user. While the app is in *Testing*, Google ends access **every 7 days** and you must press Reconnect. Publishing removes that limit, but `gmail.readonly` is a restricted permission, so a public app needs Google's review.
3. Credentials → Create OAuth client → Web application. Redirect address: `https://YOUR-APP.vercel.app/api/auth/gmail/callback`

### 4. Microsoft (for Outlook)

1. [Microsoft Entra](https://entra.microsoft.com/) → App registrations → New. Accounts: **any organisation and personal accounts**. Redirect (Web): `https://YOUR-APP.vercel.app/api/auth/outlook/callback`
2. Certificates & secrets → new client secret.
3. API permissions (delegated, Microsoft Graph): `User.Read`, `Mail.Read`, `offline_access`, `openid`, `email`, `profile`.

### 5. Vercel

Import this repository, add the variables from [`.env.example`](.env.example) under Settings → Environment Variables, and redeploy. `ALLOWED_EMAILS` decides who may sign in; the first address is the owner.

### 6. Inside the app

On **API Settings**, the owner adds the keys for Gemini, Groq, WhatsApp and Telegram, and tests them. They are stored encrypted and never shown again.

### 7. Scheduler

Put your address into [`supabase/cron.sql`](supabase/cron.sql) and run it in the SQL Editor. It makes its own secret, so there is nothing to copy. MailMind then works every 5 minutes with your browser closed. Without this step, Vercel's free plan runs it only **once a day**, and only if you set `CRON_SECRET`. Connected Accounts shows the frequency actually measured.

### 8. WhatsApp

1. [Meta for Developers](https://developers.facebook.com/apps) → create a Business app → add WhatsApp.
2. Enter the phone number ID, business account ID, app secret and a **permanent** access token (from a system user; the test token lasts one day) on API Settings.
3. Configuration → Webhook: paste the address and verify token shown on API Settings, and subscribe to `messages`.
4. Press **Create message templates**, then wait for Meta's approval.
5. WhatsApp Settings → Add number. The owner of the number confirms by sending a short code from it.

WhatsApp allows free-form messages only within 24 hours of the person's last message. Outside that, an approved template is used, which Meta may charge for. Check [Meta's price list](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing). Telegram is free.

## Good to know

- **Gemini's free tier:** Google may use what is sent to improve its products. For confidential mail, use a key from a billed project.
- **Vercel's free plan** is for personal, non-commercial use. A business should check the terms.
- The first sync reads the last 7 days, up to 200 emails per mailbox. The free AI quota then works through them a few at a time.
- Gmail promotions are recognised by Gmail's own label and use no AI quota.
- If a send times out it is marked failed and not repeated, because it may have arrived.

## Security

| What | How |
| --- | --- |
| Sign-in | OAuth 2.0 with PKCE, state and nonce; allow-list; accounts matched by provider ID, never by email |
| Sessions | Random token in an http-only cookie; only its hash is stored; sign out on all devices |
| Mailbox tokens and saved keys | AES-256-GCM, bound to the account they belong to |
| Database | Row level security on, no public access; every query is limited to the signed-in user |
| Webhooks and scheduler | Meta signature, Telegram secret, bearer secret; compared in constant time |
| AI | Email is treated as untrusted data; answers are validated; links come from the database, not the model |

## Develop

Node 22 or newer.

```bash
npm install
npm test            # logic, with the network replaced
npm run dev
npm run build && npm run test:e2e
```

`src/lib` holds all logic and does not depend on Next.js. `src/app` holds pages and thin routes. The database is reached through the small interface in `src/lib/db`, with a Supabase version and an in-memory version for tests and the demo. GitHub Actions runs the same checks against a real Postgres.
