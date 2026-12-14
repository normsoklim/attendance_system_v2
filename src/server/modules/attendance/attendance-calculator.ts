// src/server/modules/attendance/attendance-calculator.ts
// Working hour calculation from the four actual scan timestamps.
//
// TWO formulas live here, and they answer different questions:
//
// 1. calculateWorkingHours()  — the BUSINESS RULE (8-hour requirement).
//    Unclamped, actual elapsed time:
//      W = (LunchOut - MorningIn) + (EndOut - AfternoonIn)
//      ShortHours = max(0, 8h - W)
//    A late arrival therefore makes up its time: 09:00->12:00 (3h) plus
//    13:00->18:00 (5h) is a complete 8-hour day. This is the formula the
//    auto-checkout job and the short-hours report use.
//
// 2. calculateWorkingHoursFromEvents() — the SCHEDULE-CLAMPED view.
//    Morning  = min(LunchOut, 12:00) - max(MorningIn, 08:00)
//    Afternoon= min(EndOut,   17:00) - max(AfternoonIn, 13:00)
//    Used by the existing attendance UI/report columns, which show time
//    inside the contractual 08:00-12:00 / 13:00-17:00 windows.
//
// Rules shared by both:
//   - Calculate in minutes to avoid floating-point errors
//   - Sessions are INDEPENDENT: a missing scan zeroes only its own session,
//     never the other session's worked minutes (e.g. an afternoon-only day
//     still counts its afternoon minutes; a morning-only day still counts
//     its morning minutes).
//   - The lunch break is a fixed 12:00-13:00 and is never counted
//   - Recalculate when an authorized correction changes an event
//   - All times are read in Asia/Phnom_Penh, never the server's local timezone

import { getPhnomPenhMinutes } from "./utils/phnomPenhTime";

/** The 8-hour working requirement, in milliseconds. */
export const REQUIRED_WORK_MS = 8 * 60 * 60 * 1000;

/** The 8-hour working requirement, in minutes. */
export const REQUIRED_WORK_MINUTES = 8 * 60; // 480

export interface WorkingHoursCalculation {
  /** Morning session elapsed time: lunchOut - morningIn (clamped at 0). */
  morningWorkMs: number;
  /** Afternoon session elapsed time: eveningOut - afternoonIn (clamped at 0). */
  afternoonWorkMs: number;
  /** morningWorkMs + afternoonWorkMs. */
  totalWorkedMs: number;
  /** max(0, 8h - totalWorkedMs). */
  shortHoursMs: number;
  /** True when the employee completed the full 8 hours. */
  isComplete: boolean;
  /** Same values in whole minutes, ready for the Prisma columns. */
  morningWorkMinutes: number;
  afternoonWorkMinutes: number;
  totalWorkedMinutes: number;
  shortHoursMinutes: number;
}

/**
 * The 8-hour working requirement, calculated from actual elapsed time.
 *
 *   W = (L - M) + (E - A)
 *   ShortHours = max(0, 8h - W)
 *
 * This is deliberately UNCLAMPED: a late arrival is made up by staying later,
 * so 09:00->12:00 + 13:00->18:00 counts as a complete 8-hour day. Each session
 * is clamped at zero independently, so a bad time sequence can never produce a
 * negative contribution.
 *
 * A missing lunch check-out is treated as 12:00 (the automatic lunch
 * check-out rule), so a forgotten lunch scan does not erase the morning.
 */
export function calculateWorkingHours({
  morningCheckIn,
  lunchCheckOut,
  afternoonCheckIn,
  eveningCheckOut,
}: {
  morningCheckIn: Date | null;
  lunchCheckOut: Date | null;
  afternoonCheckIn: Date | null;
  eveningCheckOut: Date | null;
}): WorkingHoursCalculation {
  let morningWorkMs = 0;
  let afternoonWorkMs = 0;

  if (morningCheckIn && lunchCheckOut) {
    morningWorkMs = Math.max(
      0,
      lunchCheckOut.getTime() - morningCheckIn.getTime(),
    );
  }

  if (afternoonCheckIn && eveningCheckOut) {
    afternoonWorkMs = Math.max(
      0,
      eveningCheckOut.getTime() - afternoonCheckIn.getTime(),
    );
  }

  const totalWorkedMs = morningWorkMs + afternoonWorkMs;
  const shortHoursMs = Math.max(0, REQUIRED_WORK_MS - totalWorkedMs);

  return {
    morningWorkMs,
    afternoonWorkMs,
    totalWorkedMs,
    shortHoursMs,
    isComplete: totalWorkedMs >= REQUIRED_WORK_MS,
    morningWorkMinutes: Math.floor(morningWorkMs / 60000),
    afternoonWorkMinutes: Math.floor(afternoonWorkMs / 60000),
    totalWorkedMinutes: Math.floor(totalWorkedMs / 60000),
    shortHoursMinutes: Math.ceil(shortHoursMs / 60000),
  };
}

// Fixed daily schedule boundaries (minutes from midnight, Asia/Phnom_Penh).
const MORNING_START = 8 * 60; // 08:00
const LUNCH_START = 12 * 60; // 12:00
const AFTERNOON_START = 13 * 60; // 13:00
const DAY_END = 17 * 60; // 17:00
const LUNCH_BREAK_MINUTES = AFTERNOON_START - LUNCH_START; // 60 (12:00-13:00)

export interface WorkingHoursResult {
  totalMinutes: number;
  totalHours: number;
  morningMinutes: number;
  afternoonMinutes: number;
  lunchBreakMinutes: number;
  isComplete: boolean;
  missingScans: string[];
  hasNegative: boolean;
  message: string;
}

function toMinutes(date: Date | null | undefined): number | null {
  if (!date) return null;
  // Asia/Phnom_Penh wall-clock minutes — never the server's local timezone.
  return getPhnomPenhMinutes(date);
}

/**
 * Calculate working hours from four attendance event timestamps.
 * All times should be in the same timezone (Asia/Phnom_Penh).
 */
export function calculateWorkingHoursFromEvents({
  morningIn,
  lunchOut,
  afternoonIn,
  endOut,
}: {
  morningIn: Date | null;
  lunchOut: Date | null;
  afternoonIn: Date | null;
  endOut: Date | null;
}): WorkingHoursResult {
  const morningInM = toMinutes(morningIn);
  // Auto-assign 12:00 when the lunch check-out was forgotten, so the morning
  // session is still counted (lunch break is 12:00-13:00 regardless).
  const lunchOutRawM = toMinutes(lunchOut);
  const lunchOutM = lunchOutRawM === null ? LUNCH_START : lunchOutRawM;
  const afternoonInM = toMinutes(afternoonIn);
  const endOutM = toMinutes(endOut);

  const missingScans: string[] = [];
  if (morningInM === null) missingScans.push("Morning Check-In");
  // Lunch is only eligible with a morning check-in; without one it is
  // NOT_ELIGIBLE rather than "missing", and must not be reported as a
  // forgotten scan. With a morning check-in, a missing lunch check-out is
  // reported (its minutes are still clamped to the 12:00 boundary below).
  if (morningInM !== null && lunchOutRawM === null) missingScans.push("Lunch Check-Out");
  if (afternoonInM === null) missingScans.push("Afternoon Check-In");
  if (endOutM === null) missingScans.push("End-of-Day Check-Out");

  const isComplete =
    morningInM !== null &&
    lunchOutRawM !== null &&
    afternoonInM !== null &&
    endOutM !== null;

  let morningMinutes = 0;
  let afternoonMinutes = 0;
  let lunchBreakMinutes = 0;
  let hasNegative = false;

  // Morning session clamped to the 08:00-12:00 window.
  if (morningInM !== null && lunchOutM !== null) {
    const start = Math.max(morningInM, MORNING_START);
    const end = Math.min(lunchOutM, LUNCH_START);
    morningMinutes = Math.max(0, end - start);
    if (lunchOutM < morningInM) hasNegative = true;
  }

  // Afternoon session clamped to the 13:00-17:00 window.
  if (afternoonInM !== null && endOutM !== null) {
    const start = Math.max(afternoonInM, AFTERNOON_START);
    const end = Math.min(endOutM, DAY_END);
    afternoonMinutes = Math.max(0, end - start);
    if (endOutM < afternoonInM) hasNegative = true;
  }

  // Lunch break is a fixed 12:00-13:00 hour, counted only when both lunch scans exist.
  if (lunchOutM !== null && afternoonInM !== null) {
    lunchBreakMinutes = LUNCH_BREAK_MINUTES;
  }

  // Sessions are independent: each session contributes the minutes its own
  // scans support, even when another session's scan is missing. A missing
  // morning scan zeroes only the morning session; a missing afternoon or
  // end-of-day scan zeroes only the afternoon session. (`isComplete` above
  // still reports whether all four scans are present.)

  const totalMinutes = morningMinutes + afternoonMinutes;
  const totalHours = totalMinutes / 60;

  let message = "";
  if (!isComplete) {
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    message = `Partial attendance: missing ${missingScans.join(", ")}. ${h}h ${m}m worked in completed sessions.`;
  } else if (hasNegative) {
    message = "Invalid time sequence detected. Please review attendance records.";
  } else if (totalMinutes === 0) {
    message = "No working hours recorded.";
  } else {
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    message = `${h}h ${m}m worked (${totalMinutes} minutes).`;
  }

  return {
    totalMinutes,
    totalHours,
    morningMinutes,
    afternoonMinutes,
    lunchBreakMinutes,
    isComplete,
    missingScans,
    hasNegative,
    message,
  };
}
