/** Time-zone helpers built on Intl, so reminders follow the user's clock and not the server's. */

export interface LocalParts {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function localParts(date: Date, tz: string): LocalParts {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute };
}

/** The instant at which the clock in `tz` shows this date and time. */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string): Date {
  const wanted = Date.UTC(y, m - 1, d, h, mi);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), tz);
    const diff = wanted - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
    if (!diff) break;
    guess += diff;
  }
  return new Date(guess);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(date: Date, tz: string): string {
  const p = localParts(date, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** Midnight of the local day `offset` days from `date`. */
export function startOfDay(date: Date, tz: string, offset = 0): Date {
  const p = localParts(date, tz);
  return zonedToUtc(p.y, p.m, p.d + offset, 0, 0, tz);
}

export const validClock = (s: unknown): s is string => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export const clockMinutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

/** This local day's instant for a HH:MM clock time. */
export function atClock(date: Date, clock: string, tz: string, dayOffset = 0): Date {
  const p = localParts(date, tz);
  return zonedToUtc(p.y, p.m, p.d + dayOffset, Number(clock.slice(0, 2)), Number(clock.slice(3)), tz);
}

/** If `date` falls in the quiet window, the moment the window ends; otherwise null. Windows may cross midnight. */
export function quietUntil(date: Date, start: string, end: string, tz: string): Date | null {
  if (start === end) return null;
  const p = localParts(date, tz);
  const now = p.h * 60 + p.mi;
  const s = clockMinutes(start);
  const e = clockMinutes(end);
  if (s < e) return now >= s && now < e ? atClock(date, end, tz) : null;
  if (now >= s) return atClock(date, end, tz, 1);
  if (now < e) return atClock(date, end, tz);
  return null;
}

export function formatWhen(iso: string, hasTime: boolean, tz: string, now = new Date()): string {
  const date = new Date(iso);
  const key = dayKey(date, tz);
  const day =
    key === dayKey(now, tz) ? "Today"
    : key === dayKey(startOfDay(now, tz, 1), tz) ? "Tomorrow"
    : new Intl.DateTimeFormat("en-IN", { timeZone: tz, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(date);
  if (!hasTime) return day;
  const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  return `${day}, ${time}`;
}
