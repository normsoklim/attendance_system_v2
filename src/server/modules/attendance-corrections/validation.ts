// src/server/modules/attendance-corrections/validation.ts
//
// Pure, reusable validation for attendance-correction requests. Kept free of
// database / transport concerns so both the REST route and the Telegram webhook
// can share exactly the same rules.

import { minutesFromTime } from "@/server/modules/attendance/utils/attendanceData";
import { dateTimeInCambodia } from "./correctionData";

export type CorrectionKind = "time" | "event";

export type CorrectionInput = {
  staffId?: string;
  date?: string;
  requestedCheckIn?: string;
  requestedLunchOut?: string;
  requestedAfternoonIn?: string;
  requestedCheckOut?: string;
  // For half-day event corrections: the time of day the employee returns to work.
  returnTime?: string;
  reason?: string;
  correctionKind?: CorrectionKind;
  // For "event" corrections: credit the day as a half day (0.5) instead of full.
  halfDay?: boolean;
};

export type NormalizedCorrection = {
  staffId: string;
  date: string;
  requestedCheckIn?: string;
  requestedLunchOut?: string;
  requestedAfternoonIn?: string;
  requestedCheckOut?: string;
  returnTime?: string;
  reason: string;
  correctionKind: CorrectionKind;
};

export type ValidationResult =
  | { ok: true; value: NormalizedCorrection }
  | { ok: false; error: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/;
const MIN_REASON_LENGTH = 4;

export function isIsoDate(value?: string): value is string {
  return (
    !!value &&
    ISO_DATE.test(value) &&
    !Number.isNaN(dateTimeInCambodia(value).getTime())
  );
}

export function isTime(value?: string): value is string {
  return !!value && TIME_24H.test(value);
}

function normalizeKind(value?: CorrectionKind): CorrectionKind {
  return value === "event" ? "event" : "time";
}

function buildReason(kind: CorrectionKind, reason?: string, halfDay?: boolean): string | undefined {
  const trimmed = reason?.trim();
  if (kind === "event") {
    return `Joined event${halfDay ? " - Half day" : ""} - ${trimmed || "Official work event"}`;
  }
  return trimmed;
}

/**
 * For a "fix attendance time" correction the morning and lunch events must be
 * in the AM (before 12:00) and the afternoon and end-of-day events must be in
 * the PM (12:00 or later). Only the provided values are checked, so a
 * single-field correction is still validated. Event corrections are exempt
 * because they do not carry attendance times.
 */
function findTimePeriodError(value: NormalizedCorrection): string | null {
  if (value.correctionKind === "event") return null;
  const noonMinutes = 12 * 60;
  const checks: Array<[string, string | undefined, "am" | "pm"]> = [
    ["Check-in time", value.requestedCheckIn, "am"],
    ["Lunch check-out time", value.requestedLunchOut, "am"],
    ["Afternoon check-in time", value.requestedAfternoonIn, "pm"],
    ["Check-out time", value.requestedCheckOut, "pm"],
  ];

  for (const [label, time, period] of checks) {
    if (!time) continue;
    // "AM side" is at or before noon (12:00); "PM side" is strictly after noon.
    const isAm = minutesFromTime(time) <= noonMinutes;
    if (period === "am" && !isAm) {
      return `${label} must be in the morning (AM, 12:00 or earlier).`;
    }
    if (period === "pm" && isAm) {
      return `${label} must be in the afternoon (PM, after 12:00).`;
    }
  }
  return null;
}

/**
 * Ensures the corrected times that were supplied are in chronological order
 * (morningIn → lunchOut → afternoonIn → endOut). Only the provided values are
 * compared, so a single-field correction is still valid.
 */
function findTimeOrderError(value: NormalizedCorrection): string | null {
  const sequence: Array<[string, string | undefined]> = [
    ["Check-in time", value.requestedCheckIn],
    ["Lunch check-out time", value.requestedLunchOut],
    ["Afternoon check-in time", value.requestedAfternoonIn],
    ["Check-out time", value.requestedCheckOut],
  ];

  let previousMinutes = -1;
  for (const [label, time] of sequence) {
    if (!time) continue;
    const minutes = minutesFromTime(time);
    if (minutes < previousMinutes) {
      return `${label} must be at or after the previous time.`;
    }
    previousMinutes = minutes;
  }
  return null;
}

/**
 * Validates and normalizes a raw correction request body.
 * Returns a discriminated result so callers can early-return on failure.
 */
export function validateCorrectionInput(body: CorrectionInput): ValidationResult {
  const staffId = body.staffId?.trim();
  const date = body.date?.trim();
  const correctionKind = normalizeKind(body.correctionKind);
  const reason = buildReason(correctionKind, body.reason, body.halfDay);

  const requestedCheckIn = body.requestedCheckIn?.trim() || undefined;
  const requestedLunchOut = body.requestedLunchOut?.trim() || undefined;
  const requestedAfternoonIn = body.requestedAfternoonIn?.trim() || undefined;
  const requestedCheckOut = body.requestedCheckOut?.trim() || undefined;
  // Only meaningful for half-day event corrections. Mirrors the permission
  // flow: the employee picks the "morning" or "afternoon" session they attend.
  const returnTime = correctionKind === "event" && body.halfDay
    ? body.returnTime?.trim() || undefined
    : undefined;

  if (!staffId) {
    return { ok: false, error: "Staff is required." };
  }
  if (!isIsoDate(date)) {
    return { ok: false, error: "Correction date is required." };
  }
  if (
    correctionKind !== "event" &&
    !requestedCheckIn &&
    !requestedLunchOut &&
    !requestedAfternoonIn &&
    !requestedCheckOut
  ) {
    return { ok: false, error: "Request at least one corrected time." };
  }
  if (requestedCheckIn && !isTime(requestedCheckIn)) {
    return { ok: false, error: "Check-in time must be HH:mm." };
  }
  if (requestedLunchOut && !isTime(requestedLunchOut)) {
    return { ok: false, error: "Lunch check-out time must be HH:mm." };
  }
  if (requestedAfternoonIn && !isTime(requestedAfternoonIn)) {
    return { ok: false, error: "Afternoon check-in time must be HH:mm." };
  }
  if (requestedCheckOut && !isTime(requestedCheckOut)) {
    return { ok: false, error: "Check-out time must be HH:mm." };
  }
  if (correctionKind === "event" && body.halfDay && !returnTime) {
    return { ok: false, error: "Select the morning or afternoon session." };
  }
  if (returnTime && returnTime !== "morning" && returnTime !== "afternoon") {
    return { ok: false, error: "Return session must be morning or afternoon." };
  }
  if (!reason || reason.length < MIN_REASON_LENGTH) {
    return {
      ok: false,
      error: `Reason must be at least ${MIN_REASON_LENGTH} characters.`,
    };
  }

  const value: NormalizedCorrection = {
    staffId,
    date: date!,
    requestedCheckIn,
    requestedLunchOut,
    requestedAfternoonIn,
    requestedCheckOut,
    returnTime,
    reason,
    correctionKind,
  };

  const periodError = findTimePeriodError(value);
  if (periodError) {
    return { ok: false, error: periodError };
  }

  const orderError = findTimeOrderError(value);
  if (orderError) {
    return { ok: false, error: orderError };
  }

  return { ok: true, value };
}