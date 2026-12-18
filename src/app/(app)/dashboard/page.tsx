"use client";

import { Bell, CalendarClock, ListChecks, Mail, MailOpen, PartyPopper, Star } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { DailyChart } from "@/components/charts";
import { useApi, useMailbox } from "@/components/client";
import { Deadline, EmailModal, EmailRow } from "@/components/emails";
import { Button, Card, CardTitle, Empty, Loading, PageTitle, Problem } from "@/components/ui";
import type { Email, Task } from "@/lib/types.ts";

interface Dashboard {
  cards: Record<"total" | "unread" | "important" | "pending_tasks" | "upcoming_deadlines" | "reminders_sent", number>;
  activity: { day: string; received: number; important: number }[];
  completion: { day: string; created: number; completed: number }[];
  important: Email[];
  deadlines: Task[];
  waiting_analysis: number;
}

const CARDS = [
  ["total", "Total emails", Mail, "/inbox"],
  ["unread", "Unread emails", MailOpen, "/inbox"],
  ["important", "Important emails", Star, "/important"],
  ["pending_tasks", "Pending tasks", ListChecks, "/tasks"],
  ["upcoming_deadlines", "Upcoming deadlines", CalendarClock, "/tasks"],
  ["reminders_sent", "Reminders sent", Bell, "/history"],
] as const;

export default function DashboardPage() {
  const { accounts, scoped } = useMailbox();
  const { data, error, mutate } = useApi<Dashboard>(scoped("dashboard"), 60_000);
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return error ? <Problem error={error} retry={() => mutate()} /> : <Loading rows={6} />;
  return (
    <>
      <PageTitle title="Dashboard" hint={data.waiting_analysis ? `${data.waiting_analysis} emails are waiting for AI analysis.` : "Emails synced since you connected your mailbox."} />
      {accounts.length === 0 && (
        <Card className="mb-6"><Empty icon={<Mail />} title="Connect your first mailbox">
          <p className="mb-4">Choose Gmail or Outlook to begin.</p><Button asChild><Link href="/accounts">Connect a mailbox</Link></Button>
        </Empty></Card>
      )}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        {CARDS.map(([key, label, Icon, href]) => (
          <Link key={key} href={href} className="glass animate-rise rounded-2xl p-4 transition hover:-translate-y-0.5 hover:border-accent sm:p-5">
            <span className="flex items-center justify-between gap-2 text-sm text-muted">{label}<Icon className="size-4.5 shrink-0 text-accent-ink" /></span>
            <span className="mt-2 block text-3xl font-semibold tracking-tight">{data.cards[key].toLocaleString("en-IN")}</span>
          </Link>
        ))}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <DailyChart title="Email activity" hint="Emails per day, last 14 days" kind="area" data={data.activity} series={[{ key: "received", label: "Received" }, { key: "important", label: "High priority" }]} />
        <DailyChart title="Task completion" hint="Tasks per day, last 14 days" kind="bar" data={data.completion} series={[{ key: "created", label: "Created" }, { key: "completed", label: "Completed" }]} />
        <Card>
          <CardTitle title="Latest high-priority emails"><Button asChild variant="ghost" size="sm"><Link href="/important">See all</Link></Button></CardTitle>
          {data.important.length ? <ul className="-mx-3 divide-y divide-line">{data.important.map((e) => <li key={e.id} className="py-1"><EmailRow email={e} onOpen={() => setOpen(e.id)} /></li>)}</ul>
            : <Empty icon={<PartyPopper />} title="Nothing urgent">High-priority emails will show here.</Empty>}
        </Card>
        <Card>
          <CardTitle title="Upcoming deadlines"><Button asChild variant="ghost" size="sm"><Link href="/tasks">See all</Link></Button></CardTitle>
          {data.deadlines.length ? (
            <ul className="divide-y divide-line">
              {data.deadlines.map((t) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><span className="font-medium">{t.title}</span><Deadline at={t.due_at!} hasTime={t.due_has_time} inferred={t.due_inferred} /></li>)}
            </ul>
          ) : <Empty icon={<CalendarClock />} title="No upcoming deadlines">Dates found in your emails will show here.</Empty>}
        </Card>
      </div>
      <EmailModal id={open} onClose={() => setOpen(null)} />
    </>
  );
}
