"use client";

import {
  Bell, Bot, History, Inbox, KeyRound, LayoutDashboard, Link2, ListChecks, LogOut, Menu, MessageCircle, Moon, RefreshCw, Star, Sun, UserRound, X,
} from "lucide-react";
import { useTheme } from "next-themes";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import type { User } from "@/lib/types.ts";
import { call, MailboxProvider, send, useAction, useApi, useMailbox, useNotice } from "./client";
import { Brand, providerName } from "./logos";
import { Button, cn, Loading, Problem, Select } from "./ui";

const NAV = [
  ["/dashboard", "Dashboard", LayoutDashboard],
  ["/inbox", "Inbox", Inbox],
  ["/important", "Important Emails", Star],
  ["/assistant", "AI Assistant", Bot],
  ["/tasks", "Pending Tasks", ListChecks],
  ["/reminders", "Reminders", Bell],
  ["/whatsapp", "WhatsApp Settings", MessageCircle],
  ["/accounts", "Connected Accounts", Link2],
  ["/history", "Notification History", History],
  ["/api-settings", "API Settings", KeyRound],
  ["/profile", "Profile Settings", UserRound],
] as const;

export interface Me {
  demo: boolean;
  user: Pick<User, "email" | "name" | "role" | "created_at">;
}

export function ThemeButton() {
  const { resolvedTheme, setTheme } = useTheme();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const dark = !ready || resolvedTheme === "dark";
  return (
    <Button variant="ghost" size="icon" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} onClick={() => setTheme(dark ? "light" : "dark")}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}

function MailboxPicker() {
  const { accounts, selected, select } = useMailbox();
  if (!accounts.length) return null;
  return (
    <Select aria-label="Mailbox to work with" className="w-auto max-w-52 sm:max-w-72" value={selected} onChange={(e) => select(e.target.value)}>
      <option value="">All mailboxes</option>
      {accounts.map((a) => <option key={a.id} value={a.id}>{providerName(a.provider)}: {a.email}</option>)}
    </Select>
  );
}

function SyncButton() {
  const { accounts } = useMailbox();
  const { mutate } = useSWRConfig();
  const { busy, run } = useAction();
  const sync = () => run("sync", async () => {
    const r = await send<{ added: number; analyzed: number; problems: string[] }>("POST", "sync");
    if (r.problems.length) toast.warning(r.problems.join(" "), { duration: 8000 });
    else toast.success(`${r.added} new email${r.added === 1 ? "" : "s"}, ${r.analyzed} analysed.`);
    await mutate(() => true);
  });
  // A mailbox just connected has never been read: do that at once instead of waiting for the scheduler.
  const started = useRef(false);
  const first = accounts.some((a) => a.status === "active" && a.sync_enabled && !a.last_synced_at && !a.last_sync_error);
  useEffect(() => {
    if (!first || started.current) return;
    started.current = true;
    toast.info("Reading your last 7 days of email. This can take a minute.");
    void sync();
  });
  return <Button variant="outline" busy={busy === "sync"} onClick={sync} aria-label="Sync now">{busy !== "sync" && <RefreshCw />}<span className="hidden sm:inline">Sync now</span></Button>;
}

export function Shell({ children }: { children: ReactNode }) {
  const { data: me, error, mutate } = useApi<Me>("me");
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const router = useRouter();
  const { busy, run } = useAction();
  useNotice();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (error?.status === 401) router.replace("/");
  }, [error, router]);

  if (!me) {
    return <main className="mx-auto max-w-xl p-8">{error && error.status !== 401 ? <Problem error={error} retry={() => mutate()} /> : <Loading />}</main>;
  }
  const leave = () => run("leave", async () => {
    await call("DELETE", "/api/auth/session");
    window.location.assign("/"); // A full load, so no mail stays in memory.
  });

  return (
    <MailboxProvider>
      <div className="lg:pl-64">
        {open && <button type="button" aria-label="Close menu" className="fixed inset-0 z-20 bg-black/50 lg:hidden" onClick={() => setOpen(false)} />}
        <aside className={cn("glass fixed inset-y-0 left-0 z-30 flex w-64 flex-col border-y-0 border-l-0 p-4 transition-[translate,visibility] lg:visible lg:translate-x-0", open ? "visible translate-x-0" : "invisible -translate-x-full")}>
          <div className="mb-6 flex items-center justify-between px-2 pt-1">
            <Brand />
            <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)}><X /></Button>
          </div>
          <nav className="-mx-1 flex-1 space-y-1 overflow-y-auto px-1" aria-label="Main">
            {NAV.map(([href, label, Icon]) => (
              <Link key={href} href={href} aria-current={path === href ? "page" : undefined}
                className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition", path === href ? "bg-accent text-white shadow-lg shadow-blue-600/20" : "text-muted hover:bg-raised hover:text-ink")}>
                <Icon className="size-4.5" />{label}
              </Link>
            ))}
          </nav>
          <div className="mt-3 border-t border-line pt-3">
            <p className="truncate px-2 text-sm font-medium">{me.user.name ?? me.user.email}</p>
            <p className="truncate px-2 text-xs text-muted">{me.user.email}</p>
            <Button variant="ghost" className="mt-2 w-full justify-start px-2" busy={busy === "leave"} onClick={leave}><LogOut />{me.demo ? "Leave demo" : "Sign out"}</Button>
          </div>
        </aside>

        <header className="sticky top-0 z-10 flex h-16 items-center gap-2 border-b border-line bg-bg/80 px-4 backdrop-blur-md sm:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setOpen(true)}><Menu /></Button>
          <div className="flex-1" />
          <MailboxPicker />
          <SyncButton />
          <ThemeButton />
        </header>
        <main className="mx-auto max-w-6xl p-4 sm:p-6">
          {me.demo && (
            <p className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
              <strong>Demo:</strong> everything here is invented sample data. Nothing is sent, and changes are temporary.
            </p>
          )}
          {children}
        </main>
      </div>
    </MailboxProvider>
  );
}
