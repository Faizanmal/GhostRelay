/**
 * Calendar days as integers YYYYMMDD (signed payloads hold no floats or timestamps for dates).
 * Arithmetic goes through UTC so results never depend on the device time zone.
 */
export type Day = number;

export function isDay(value: unknown): value is Day {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return false;
  const y = Math.floor(value / 10000);
  const m = Math.floor(value / 100) % 100;
  const d = value % 100;
  if (y < 1970 || y > 9999 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function dayFromParts(y: number, m: number, d: number): Day {
  return y * 10000 + m * 100 + d;
}

/** The local calendar day of a JS date (what the user sees on their device). */
export function dayOf(date: Date): Day {
  return dayFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function toUtc(day: Day): Date {
  return new Date(Date.UTC(Math.floor(day / 10000), (Math.floor(day / 100) % 100) - 1, day % 100));
}

function fromUtc(date: Date): Day {
  return dayFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

export function addDays(day: Day, n: number): Day {
  const d = toUtc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUtc(d);
}

export function daysBetween(from: Day, to: Day): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000);
}

/** 0 = Monday ... 6 = Sunday (ISO). */
export function weekday(day: Day): number {
  return (toUtc(day).getUTCDay() + 6) % 7;
}

export function startOfWeek(day: Day): Day {
  return addDays(day, -weekday(day));
}

export function startOfMonth(day: Day): Day {
  return Math.floor(day / 100) * 100 + 1;
}

export function daysInMonth(day: Day): number {
  const y = Math.floor(day / 10000);
  const m = Math.floor(day / 100) % 100;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** UTC day of an epoch-milliseconds instant. Projections use this so every replica derives the same day. */
export function utcDayOf(ms: number): Day {
  return fromUtc(new Date(ms));
}

/** "2026-11-14" */
export function formatDay(day: Day): string {
  const s = String(day);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** Parses "YYYY-MM-DD" (an `<input type=date>` value); null when empty or invalid. */
export function parseDay(text: string): Day | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const day = dayFromParts(Number(m[1]), Number(m[2]), Number(m[3]));
  return isDay(day) ? day : null;
}
