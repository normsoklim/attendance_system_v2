// src/lib/format/dates.ts
//
// Shared date/time formatting helpers.
//
// The canonical display format across the app is `DD-MM-YYYY` (day first).
// Dates are stored/transported as `YYYY-MM-DD` (date-only) or full ISO
// strings; these helpers convert them for display only and never mutate the
// underlying values.

const PHNOM_PENH_TZ = "Asia/Phnom_Penh";

/**
 * Format a `YYYY-MM-DD` date (or any parseable date) as `DD-MM-YYYY`.
 * Returns `-` for empty input and the original value when it can't be parsed.
 */
export function formatDateDisplay(value?: string | Date | null): string {
  if (!value) return "-";

  // Fast path for the canonical `YYYY-MM-DD` date-only string.
  if (typeof value === "string") {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match) {
      const [, y, m, d] = match;
      return `${d}-${m}-${y}`;
    }
  }

  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);

  const day = String(parsed.getDate()).padStart(2, "0");
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const year = parsed.getFullYear();
  return `${day}-${month}-${year}`;
}

/**
 * Format a date/time value as `DD-MM-YYYY HH:mm` in the Phnom Penh timezone.
 * Returns `-` for empty input and the original value when it can't be parsed.
 */
export function formatDateTimeDisplay(value?: string | Date | null): string {
  if (!value) return "-";

  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);

  const date = formatDateDisplay(parsed);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: PHNOM_PENH_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(parsed);
  return `${date} ${time}`;
}