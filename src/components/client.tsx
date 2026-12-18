"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { CronRun, MailAccount, Priority, Settings } from "@/lib/types.ts";
import type { Tone } from "./ui";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function call<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError("You seem to be offline. Please try again.", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? "Something went wrong. Please try again.", res.status);
  return data as T;
}

export const send = <T = unknown>(method: string, path: string, body?: unknown) => call<T>(method, `/api/app/${path}`, body);

/** Reads from the app's API. Pass null to wait. */
export const useApi = <T,>(path: string | null, refreshInterval = 0) =>
  useSWR<T, ApiError>(path && `/api/app/${path}`, (url: string) => call<T>("GET", url), {
    refreshInterval, keepPreviousData: true, shouldRetryOnError: false,
  });

/** Runs an action with a busy flag and shows what went wrong. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async (key: string, fn: () => Promise<unknown>, success?: string) => {
    setBusy(key);
    try {
      await fn();
      if (success) toast.success(success);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, run };
}

export type Account = Pick<MailAccount, "id" | "provider" | "email" | "status" | "sync_enabled" | "last_synced_at" | "last_sync_error">;
export interface AccountsData {
  accounts: Account[];
  frequency: { lastRun: CronRun | null; minutes: number | null };
}

interface Mailbox {
  accounts: Account[];
  /** The mailbox the user works with now, or "" for all of them. */
  selected: string;
  select: (id: string) => void;
  /** Adds the chosen mailbox to an API path. */
  scoped: (path: string) => string;
}
const MailboxContext = createContext<Mailbox>({ accounts: [], selected: "", select: () => {}, scoped: (p) => p });
export const useMailbox = () => useContext(MailboxContext);

const CHOICE = "mailmind-mailbox"; // Only the mailbox's id; nothing secret is kept in the browser.

export function MailboxProvider({ children }: { children: ReactNode }) {
  const { data } = useApi<AccountsData>("accounts");
  const [choice, setChoice] = useState("");
  useEffect(() => setChoice(localStorage.getItem(CHOICE) ?? ""), []);
  const accounts = data?.accounts ?? [];
  const selected = accounts.some((a) => a.id === choice) ? choice : "";
  return (
    <MailboxContext.Provider value={{
      accounts, selected,
      select: (id) => {
        localStorage.setItem(CHOICE, id);
        setChoice(id);
      },
      scoped: (p) => (selected ? `${p}${p.includes("?") ? "&" : "?"}account=${selected}` : p),
    }}>
      {children}
    </MailboxContext.Provider>
  );
}

export const useSettings = () => useApi<Settings>("settings");
export const useTimezone = () => useSettings().data?.timezone ?? "Asia/Kolkata";

export const PRIORITY: Record<Priority, { label: string; tone: Tone }> = {
  high: { label: "High priority", tone: "danger" },
  medium: { label: "Medium priority", tone: "warn" },
  low: { label: "Low priority", tone: "neutral" },
  promotional: { label: "Promotional", tone: "neutral" },
  spam: { label: "Spam / irrelevant", tone: "neutral" },
};

export function ago(iso: string | null): string {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}

/** One-time message left by the sign-in redirect. */
export function useNotice() {
  useEffect(() => {
    const raw = document.cookie.split("; ").find((c) => c.startsWith("mm_notice="))?.slice(10);
    if (!raw) return;
    document.cookie = "mm_notice=; path=/; max-age=0";
    try {
      const n = JSON.parse(decodeURIComponent(raw)) as { kind: "error" | "success"; text: string };
      // A moment later, so the toast area is on the page first.
      setTimeout(() => (n.kind === "error" ? toast.error(n.text, { duration: 12000 }) : toast.success(n.text)), 100);
    } catch {
      // Not ours; ignore.
    }
  }, []);
}
