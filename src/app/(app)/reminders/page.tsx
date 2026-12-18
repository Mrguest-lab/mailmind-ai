"use client";

import { AlarmClock, Bell, Check, Plus, X } from "lucide-react";
import { useState } from "react";
import { send, useAction, useApi, useTimezone } from "@/components/client";
import { ReminderForm } from "@/components/reminder-form";
import { ScheduleSettings } from "@/components/schedule-settings";
import { Badge, Button, Card, CardTitle, Empty, Loading, Modal, PageTitle, Problem } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { fromLocalInput, WhenInput } from "@/components/when";
import { formatWhen } from "@/lib/time.ts";
import type { Reminder, ReminderKind } from "@/lib/types.ts";

const KIND: Record<ReminderKind, string> = {
  urgent: "Urgent email", deadline: "Deadline", follow_up: "Follow-up", daily_tasks: "Pending tasks",
  morning_digest: "Morning summary", evening_digest: "Evening summary", custom: "Set by you",
};
const STATUS: Record<Reminder["status"], [string, Tone]> = {
  scheduled: ["Scheduled", "accent"], sent: ["Sent", "good"], done: ["Completed", "good"], cancelled: ["Cancelled", "neutral"], skipped: ["Not sent", "warn"],
};
const every = (minutes: number) => (minutes >= 1440 ? `${minutes / 1440} day(s)` : `${minutes / 60} hour(s)`);

export default function RemindersPage() {
  const { data, error, mutate } = useApi<{ scheduled: Reminder[]; past: Reminder[] }>("reminders", 30_000);
  const tz = useTimezone();
  const { busy, run } = useAction();
  const [adding, setAdding] = useState(false);
  const [snooze, setSnooze] = useState<Reminder | null>(null);
  const [until, setUntil] = useState("");
  const act = (r: Reminder, method: string, body: object | undefined, message: string) => run(r.id, async () => {
    await send(method, `reminders/${r.id}`, body);
    await mutate();
    setSnooze(null);
  }, message);

  const row = (r: Reminder) => {
    const live = r.status === "scheduled" || r.status === "sent";
    return (
      <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="text-sm font-medium break-words">{r.title}</p>
          <p className="text-xs text-muted">
            {[formatWhen(r.due_at, true, tz), r.repeat_minutes && `repeats every ${every(r.repeat_minutes)}`, r.status_reason].filter(Boolean).join(" · ")}
          </p>
        </div>
        <Badge>{KIND[r.kind]}</Badge>
        {r.status !== "scheduled" && <Badge tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge>}
        {live && (
          <div className="flex">
            <Button variant="ghost" size="icon" aria-label={`Snooze ${r.title}`} onClick={() => { setUntil(""); setSnooze(r); }}><AlarmClock /></Button>
            <Button variant="ghost" size="icon" aria-label={`Mark ${r.title} complete`} disabled={busy === r.id} onClick={() => act(r, "PATCH", { action: "done" }, "Marked complete.")}><Check /></Button>
            {r.status === "scheduled" && <Button variant="ghost" size="icon" aria-label={`Cancel ${r.title}`} disabled={busy === r.id} onClick={() => act(r, "DELETE", undefined, "Cancelled.")}><X /></Button>}
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      <PageTitle title="Reminders"><Button onClick={() => setAdding(true)}><Plus />New reminder</Button></PageTitle>
      <div className="grid items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Card>
            <CardTitle title="Coming up" />
            {!data ? (error ? <Problem error={error} retry={() => mutate()} /> : <Loading />)
              : data.scheduled.length ? <ul className="divide-y divide-line">{data.scheduled.map(row)}</ul>
              : <Empty icon={<Bell />} title="Nothing scheduled">Reminders are added when emails need you, or set one yourself.</Empty>}
          </Card>
          {data && data.past.length > 0 && <Card><CardTitle title="Earlier" /><ul className="divide-y divide-line">{data.past.map(row)}</ul></Card>}
        </div>
        <ScheduleSettings />
      </div>
      <Modal open={adding} onClose={() => setAdding(false)} title="New reminder">
        <ReminderForm onDone={() => { setAdding(false); mutate(); }} />
      </Modal>
      <Modal open={Boolean(snooze)} onClose={() => setSnooze(null)} title="Snooze until" description={snooze?.title}>
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          if (snooze) act(snooze, "PATCH", { action: "snooze", due_at: fromLocalInput(until, tz) }, "Snoozed.");
        }}>
          <WhenInput required value={until} onChange={setUntil} tz={tz} />
          <Button type="submit" busy={busy !== null && busy === snooze?.id}>Snooze</Button>
        </form>
      </Modal>
    </>
  );
}
