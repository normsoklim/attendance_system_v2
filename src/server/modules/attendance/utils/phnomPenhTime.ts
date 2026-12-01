// src/server/modules/attendance/utils/phnomPenhTime.ts
// Timezone helpers for Asia/Phnom_Penh (UTC+7).
// All attendance decisions use Cambodia local time regardless of server clock.

export const PNOMPENH_TIMEZONE = "Asia/Phnom_Penh";

/** Current date in Asia/Phnom_Penh as a YYYY-MM-DD string. */
export function getPhnomPenhDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: PNOMPENH_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Midnight of the current Phnom Penh work date (stored as +07:00). */
export function getPhnomPenhWorkDate(date: Date = new Date()): Date {
  return new Date(`${getPhnomPenhDateString(date)}T00:00:00+07:00`);
}

/** Minutes since midnight in Asia/Phnom_Penh for the given instant. */
export function getPhnomPenhMinutes(date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PNOMPENH_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}

/** Parse an "HH:mm" string into minutes since midnight. */
export function timeToMinutes(time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

/** Format an instant as "HH:mm" in Asia/Phnom_Penh. */
export function formatPhnomPenhTime(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: PNOMPENH_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/** Format an instant as a readable date (e.g. "21 November 2026") in Phnom Penh. */
export function formatPhnomPenhDate(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: PNOMPENH_TIMEZONE,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}