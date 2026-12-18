"use client";

import type { Settings } from "@/lib/types.ts";
import { send, useAction, useApi, useSettings } from "./client";
import type { AccountsData } from "./client";
import { Button, Card, CardTitle, Input, Loading, Problem, Select, Toggle } from "./ui";

export function useSaveSettings() {
  const { data, error, mutate } = useSettings();
  const { run } = useAction();
  const save = (patch: Partial<Settings>) => run("settings", async () => {
    await mutate(send<Settings>("PATCH", "settings", patch), { optimisticData: { ...data!, ...patch }, rollbackOnError: true, revalidate: false });
  });
  return { settings: data, error, retry: () => mutate(), save };
}

/** Says what the scheduler has really been doing, because free plans differ. */
export function Frequency() {
  const { data } = useApi<AccountsData>("accounts", 60_000);
  if (!data) return null;
  const { minutes, lastRun } = data.frequency;
  if (!lastRun) return <>The scheduler has not run yet. Until it is set up, emails sync only when you press Sync now.</>;
  const every = minutes === null ? "The scheduler has only just started"
    : minutes >= 1200 ? "The scheduler runs about once a day"
    : `The scheduler runs about every ${minutes} minute${minutes === 1 ? "" : "s"}`;
  return <>{every}. Reminders can arrive that much later than the time you choose.</>;
}

const LEADS = [[10080, "1 week"], [2880, "2 days"], [1440, "1 day"], [360, "6 hours"], [120, "2 hours"], [30, "30 minutes"], [0, "At the deadline"]] as const;

export function ScheduleSettings() {
  const { settings: s, error, retry, save } = useSaveSettings();
  if (!s) return <Card>{error ? <Problem error={error} retry={retry} /> : <Loading />}</Card>;
  const time = (key: "morning_time" | "evening_time" | "daily_tasks_time" | "dnd_start" | "dnd_end", label: string) => (
    <Input type="time" aria-label={label} className="w-32" value={s[key]} onChange={(e) => e.target.value && save({ [key]: e.target.value })} />
  );
  return (
    <Card>
      <CardTitle title="Automatic reminders" hint={<Frequency />} />
      <div className="divide-y divide-line">
        <Toggle label="Urgent emails at once" hint="High-priority emails, as soon as they are found" checked={s.urgent_enabled} onChange={(v) => save({ urgent_enabled: v })} />
        <div>
          <Toggle label="Morning summary" checked={s.morning_enabled} onChange={(v) => save({ morning_enabled: v })} />
          {s.morning_enabled && <div className="pb-3">{time("morning_time", "Morning summary time")}</div>}
        </div>
        <div>
          <Toggle label="Evening summary" checked={s.evening_enabled} onChange={(v) => save({ evening_enabled: v })} />
          {s.evening_enabled && <div className="pb-3">{time("evening_time", "Evening summary time")}</div>}
        </div>
        <div>
          <Toggle label="Daily pending tasks" checked={s.daily_tasks_enabled} onChange={(v) => save({ daily_tasks_enabled: v })} />
          {s.daily_tasks_enabled && <div className="pb-3">{time("daily_tasks_time", "Daily tasks time")}</div>}
        </div>
        <div>
          <Toggle label="Deadline reminders" hint="How long before the deadline" checked={s.deadline_enabled} onChange={(v) => save({ deadline_enabled: v })} />
          {s.deadline_enabled && (
            <div className="flex flex-wrap gap-2 pb-3">
              {LEADS.map(([m, label]) => {
                const on = s.deadline_lead_minutes.includes(m);
                return (
                  <Button key={m} size="sm" variant={on ? "primary" : "outline"} aria-pressed={on}
                    onClick={() => save({ deadline_lead_minutes: on ? s.deadline_lead_minutes.filter((x) => x !== m) : [...s.deadline_lead_minutes, m] })}>
                    {label}
                  </Button>
                );
              })}
            </div>
          )}
        </div>
        <div>
          <Toggle label="Follow-up reminders" hint="When someone is still waiting for your reply" checked={s.follow_up_enabled} onChange={(v) => save({ follow_up_enabled: v })} />
          {s.follow_up_enabled && (
            <Select aria-label="Follow up after" className="mb-3 w-auto" value={s.follow_up_hours} onChange={(e) => save({ follow_up_hours: Number(e.target.value) })}>
              {[...new Set([4, 12, 24, 48, 72, s.follow_up_hours])].sort((a, b) => a - b).map((h) => <option key={h} value={h}>After {h} hours</option>)}
            </Select>
          )}
        </div>
        <div className="flex items-center justify-between gap-4 py-3">
          <div>
            <p className="text-sm font-medium">Repeat until complete</p>
            <p className="text-xs text-muted">For new urgent and deadline reminders</p>
          </div>
          <Select aria-label="Repeat until complete" className="w-auto" value={s.repeat_hours} onChange={(e) => save({ repeat_hours: Number(e.target.value) })}>
            {[...new Set([0, 1, 3, 6, 24, s.repeat_hours])].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{h === 0 ? "Off" : `Every ${h} h`}</option>)}
          </Select>
        </div>
        <div>
          <Toggle label="Do Not Disturb" hint="Automatic reminders wait until it ends" checked={s.dnd_enabled} onChange={(v) => save({ dnd_enabled: v })} />
          {s.dnd_enabled && (
            <>
              <div className="flex items-center gap-2 text-sm text-muted">{time("dnd_start", "Do Not Disturb from")} to {time("dnd_end", "Do Not Disturb until")}</div>
              <Toggle label="Let urgent emails through" checked={s.dnd_allow_urgent} onChange={(v) => save({ dnd_allow_urgent: v })} />
            </>
          )}
        </div>
      </div>
    </Card>
  );
}
