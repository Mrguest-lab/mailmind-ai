"use client";

import { atClock, localParts, MINUTE, zonedToUtc } from "@/lib/time.ts";
import { Button, Input } from "./ui";

const pad = (n: number) => String(n).padStart(2, "0");

/** Date and time fields work in the zone chosen in Profile Settings, whatever the computer is set to. */
export function toLocalInput(date: Date, tz: string): string {
  const p = localParts(date, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}
export function fromLocalInput(value: string, tz: string): string | null {
  const m = value.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/);
  return m ? zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], tz).toISOString() : null;
}

export function WhenInput({ value, onChange, tz, required }: { value: string; onChange: (v: string) => void; tz: string; required?: boolean }) {
  const now = new Date();
  const quick: [string, Date][] = [
    ["In 1 hour", new Date(+now + 60 * MINUTE)],
    ["Tomorrow 9 AM", atClock(now, "09:00", tz, 1)],
    ["In 1 week", atClock(now, "09:00", tz, 7)],
  ];
  return (
    <div className="space-y-2">
      <Input type="datetime-local" aria-label="Date and time" required={required} value={value} onChange={(e) => onChange(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        {quick.map(([label, d]) => <Button key={label} variant="outline" size="sm" onClick={() => onChange(toLocalInput(d, tz))}>{label}</Button>)}
      </div>
    </div>
  );
}
