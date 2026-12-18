"use client";

import { CircleCheck, CircleDashed, Copy, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { send, useAction, useApi } from "@/components/client";
import { Badge, Button, Card, CardTitle, Input, Loading, PageTitle, Problem } from "@/components/ui";

interface Config {
  owner: boolean;
  status: Record<string, "env" | "saved" | "missing">;
  models: { gemini: string; groq: string };
  urls: Record<"google" | "microsoft" | "whatsapp" | "cron", string>;
  whatsapp_verify_token: string | null;
}

const CopyLine = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-center gap-2 rounded-xl border border-line p-2 pl-3">
    <span className="min-w-0 flex-1">
      <span className="block text-xs text-muted">{label}</span>
      <span className="block font-mono text-xs break-all">{value}</span>
    </span>
    <Button variant="ghost" size="icon" aria-label={`Copy ${label}`}
      onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Copied."), () => toast.error("Could not copy."))}><Copy /></Button>
  </div>
);

const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent-ink underline">{children}</a>
);

const Section = ({ title, hint, children, extra }: { title: string; hint: ReactNode; children: ReactNode; extra?: ReactNode }) => (
  <Card>
    <CardTitle title={title} hint={hint} />
    <div className="divide-y divide-line">{children}</div>
    {extra && <div className="mt-3 space-y-3">{extra}</div>}
  </Card>
);

export default function ApiSettingsPage() {
  const { data: c, error, mutate } = useApi<Config>("config");
  const { busy, run } = useAction();
  const [values, setValues] = useState<Record<string, string>>({});
  if (!c) return error ? <Problem error={error} retry={() => mutate()} /> : <Loading rows={6} />;

  const line = (key: string, label: string, editable: boolean, optional = false) => {
    const status = c.status[key] ?? "missing";
    const save = (value: string, message: string) => run(key, async () => {
      await send("PUT", "config", { key, value });
      setValues((v) => ({ ...v, [key]: "" }));
      await mutate();
    }, message);
    return (
      <div className="py-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {status === "missing" ? <CircleDashed className="size-4 text-muted" /> : <CircleCheck className="size-4 text-good" />}
          <span className="font-medium">{label}</span>
          <Badge tone={status === "missing" ? (optional ? "neutral" : "warn") : "good"}>
            {status === "env" ? "Set on hosting" : status === "saved" ? "Saved here, encrypted" : optional ? "Optional" : "Missing"}
          </Badge>
          {!editable && <code className="text-xs break-all text-muted">{key}</code>}
        </div>
        {editable && c.owner && status !== "env" && (
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); save(values[key] ?? "", "Saved."); }}>
            <Input type="password" autoComplete="off" aria-label={label} placeholder={status === "saved" ? "Paste a new value to replace it" : "Paste the value"}
              value={values[key] ?? ""} onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
            <Button type="submit" variant="outline" disabled={!values[key]?.trim()} busy={busy === key}>Save</Button>
            {status === "saved" && <Button variant="danger" onClick={() => save("", "Removed.")}>Remove</Button>}
          </form>
        )}
      </div>
    );
  };
  const act = (action: string, label: string) => (
    <Button variant="outline" size="sm" disabled={!c.owner} busy={busy === action} onClick={() => run(action, async () => {
      const r = await send<{ message?: string; templates?: Record<string, string> }>("POST", "config", { action });
      toast.success(r.message ?? Object.entries(r.templates ?? {}).map(([n, s]) => `${n}: ${s.toLowerCase().replaceAll("_", " ")}`).join(", "), { duration: 8000 });
    })}>{label}</Button>
  );

  return (
    <>
      <PageTitle title="API Settings" hint="Keys stay on the server. Once saved, a key is never shown again, not even to you." />
      {!c.owner && <p className="mb-6 rounded-xl border border-line bg-raised p-4 text-sm">Only the app owner can change these settings.</p>}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Section title="AI" hint={<>Gemini reads your emails first ({c.models.gemini}); Groq steps in if it fails ({c.models.groq}).</>} extra={
          <>
            <p className="flex gap-2 rounded-xl bg-amber-500/10 p-3 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span>On Gemini&apos;s free tier, Google may use what is sent to improve its products. For confidential mail, use a key from a billed project. <Out href="https://ai.google.dev/gemini-api/terms">Google&apos;s terms</Out></span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {act("test_gemini", "Test Gemini")}{act("test_groq", "Test Groq")}
              <span className="text-sm">Get keys: <Out href="https://aistudio.google.com/apikey">Gemini</Out>, <Out href="https://console.groq.com/keys">Groq</Out></span>
            </div>
          </>}>
          {line("GEMINI_API_KEY", "Gemini API key", true)}
          {line("GROQ_API_KEY", "Groq API key", true, true)}
        </Section>
        <Section title="WhatsApp Cloud API" hint={<>From your app at <Out href="https://developers.facebook.com/apps">Meta for Developers</Out>.</>} extra={
          <>
            <CopyLine label="Webhook address (subscribe to “messages”)" value={c.urls.whatsapp} />
            {c.whatsapp_verify_token && <CopyLine label="Webhook verify token" value={c.whatsapp_verify_token} />}
            <div className="flex flex-wrap gap-2">{act("test_whatsapp", "Test connection")}{act("create_templates", "Create message templates")}{act("templates", "Template status")}</div>
          </>}>
          {line("WHATSAPP_ACCESS_TOKEN", "Access token (permanent)", true)}
          {line("WHATSAPP_PHONE_NUMBER_ID", "Phone number ID", true)}
          {line("WHATSAPP_BUSINESS_ACCOUNT_ID", "Business account ID", true)}
          {line("WHATSAPP_APP_SECRET", "App secret", true)}
        </Section>
        <Section title="Telegram" hint={<>A free alternative. Make a bot with <Out href="https://t.me/BotFather">@BotFather</Out>.</>} extra={act("setup_telegram", "Connect the bot")}>
          {line("TELEGRAM_BOT_TOKEN", "Bot token", true, true)}
        </Section>
        <Section title="Sign-in and hosting" hint="Set these on Vercel under Settings, Environment Variables, then redeploy." extra={
          <>
            <CopyLine label="Google redirect address" value={c.urls.google} />
            <CopyLine label="Microsoft redirect address" value={c.urls.microsoft} />
            <CopyLine label="Scheduler address" value={c.urls.cron} />
          </>}>
          {line("GOOGLE_CLIENT_ID", "Google client ID", false)}
          {line("GOOGLE_CLIENT_SECRET", "Google client secret", false)}
          {line("MICROSOFT_CLIENT_ID", "Microsoft client ID", false, true)}
          {line("MICROSOFT_CLIENT_SECRET", "Microsoft client secret", false, true)}
          {line("SUPABASE_URL", "Supabase URL", false)}
          {line("SUPABASE_SERVICE_ROLE_KEY", "Supabase server key", false)}
          {line("ENCRYPTION_KEY", "Encryption key", false, true)}
          {line("CRON_SECRET", "Cron secret", false, true)}
          {line("ALLOWED_EMAILS", "Who may sign in", false)}
        </Section>
      </div>
    </>
  );
}
