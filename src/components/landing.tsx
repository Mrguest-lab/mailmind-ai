"use client";

import { BellRing, Languages, LockKeyhole, TriangleAlert } from "lucide-react";
import { call, useAction, useNotice } from "./client";
import { Brand, GoogleLogo, MicrosoftLogo } from "./logos";
import { ThemeButton } from "./shell";
import { Button } from "./ui";

const POINTS = [
  [BellRing, "Reminders on WhatsApp", "Deadlines, payments, meetings and clients waiting for your reply."],
  [Languages, "English, Hindi and Hinglish", "Every AI-inferred date is labelled, and never made up."],
  [LockKeyhole, "Read-only and private", "It cannot send or delete mail, and email text is never stored."],
] as const;

export function Landing({ google, microsoft, demo, problems }: { google: boolean; microsoft: boolean; demo: boolean; problems: string[] }) {
  const { busy, run } = useAction();
  useNotice();
  const option = (ready: boolean, provider: string, logo: React.ReactNode, label: string) =>
    ready ? (
      <Button asChild variant="outline" className="h-12 w-full text-base"><a href={`/api/auth/${provider}/start`}>{logo}{label}</a></Button>
    ) : (
      <Button variant="outline" className="h-12 w-full text-base" disabled>{logo}{label}</Button>
    );
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-5">
      <header className="flex h-20 items-center justify-between"><Brand /><ThemeButton /></header>
      <main className="grid flex-1 items-center gap-10 py-8 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
        <div className="animate-rise">
          <h1 className="text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-5xl">The emails that matter, on your WhatsApp.</h1>
          <p className="mt-4 max-w-lg text-lg text-muted">MailMind reads your Gmail or Outlook, finds what needs you, and reminds you in time.</p>
          <ul className="mt-8 space-y-5">
            {POINTS.map(([Icon, title, text]) => (
              <li key={title} className="flex gap-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent-ink"><Icon className="size-5" /></span>
                <span><span className="block font-medium">{title}</span><span className="text-sm text-muted">{text}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <div className="glass animate-rise rounded-3xl p-6 shadow-2xl shadow-blue-950/20 sm:p-8">
          <h2 className="text-xl font-semibold">Choose your mailbox</h2>
          <p className="mt-1 mb-6 text-sm text-muted">Start with either one. You can add more accounts of both kinds later.</p>
          <div className="space-y-3">
            {option(google, "gmail", <GoogleLogo />, "Continue with Google")}
            {option(microsoft, "outlook", <MicrosoftLogo />, "Continue with Outlook")}
          </div>
          {problems.length > 0 && (
            <div className="mt-5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
              <p className="flex items-center gap-2 font-medium"><TriangleAlert className="size-4" />Setup is not finished</p>
              <p className="mt-1 text-muted">Missing or not working yet. The app owner sets these on the hosting page:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 font-mono text-xs break-words">{problems.map((m) => <li key={m}>{m}</li>)}</ul>
            </div>
          )}
          {demo && (
            <Button variant="ghost" className="mt-4 w-full" busy={busy === "demo"} onClick={() => run("demo", async () => {
              await call("POST", "/api/auth/session");
              window.location.assign("/dashboard");
            })}>Look around with sample data</Button>
          )}
        </div>
      </main>
    </div>
  );
}
