// src/server/modules/attendance/attendance-calculator.ts
// Working hour calculation from the four actual scan timestamps.
//
// Formula (clamped to the fixed daily schedule):
//   Morning  = min(LunchOut, 12:00) - max(MorningIn, 08:00)   -> 08:00-12:00 window
//   Afternoon= min(EndOut,   17:00) - max(AfternoonIn, 13:00) -> 13:00-17:00 window
//   Lunch    = 12:00-13:00 (fixed one hour, always excluded)
//
// Rules:
//   - Calculate in minutes to avoid floating-point errors
//   - Sessions are INDEPENDENT: a missing scan zeroes only its own session,
//     never the other session's worked minutes (e.g. an afternoon-only day
//     still counts its afternoon minutes; a morning-only day still counts
//     its morning minutes). `isComplete` still reports whether all four
//     scans are present.
//   - The lunch break is a fixed 12:00-13:00 and is never counted
//   - Morning/afternoon scans are clamped to the 08:00-12:00 / 13:00-17:00 windows
//   - A full 08:00-12:00 + 13:00-17:00 day equals exactly 8 hours
//   - Recalculate when an authorized correction changes an event
//   - All times are read in Asia/Phnom_Penh, never the server's local timezone

import { getPhnomPenhMinutes } from "./utils/phnomPenhTime";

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
