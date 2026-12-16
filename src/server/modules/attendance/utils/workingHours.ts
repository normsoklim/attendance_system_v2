// src/server/modules/attendance/utils/workingHours.ts
// Automatic working hour calculation using four attendance scans.
//
// Formula (clamped to the fixed daily schedule):
//   Morning  = min(LunchOut, 12:00) - max(MorningIn, 08:00)   -> 08:00-12:00 window
//   Afternoon= min(EndOut,   17:00) - max(AfternoonIn, 13:00) -> 13:00-17:00 window
//   Lunch    = 12:00-13:00 (fixed one hour, always excluded)
//
// Rules:
//   - Calculate working hours automatically from the four scans
//   - Calculate total working minutes
//   - The lunch break is a fixed 12:00-13:00 hour and is never counted
//   - Morning/afternoon scans are clamped to the 08:00-12:00 / 13:00-17:00 windows
//   - A full 08:00-12:00 + 13:00-17:00 day equals exactly 8 hours
//   - A HALF DAY (exactly one complete session, e.g. 08:00-12:00 or 13:00-17:00)
//     is a legitimate 4-hour day: it is countable and its requirement is 4h
//   - Detect incomplete attendance (missing scans)
//   - Avoid negative working hours
//   - Recalculate when an authorized Admin corrects attendance

import type { AttendanceRecord } from "@/shared/types";

export const WORK_RULES = {
  start: "08:00",
  end: "17:00",
  lateAt: "08:01",
} as const;

/** The full-day requirement, in minutes. */
export const REQUIRED_WORK_MINUTES = 8 * 60; // 480

/** The half-day (single session) requirement, in minutes. */
export const HALF_DAY_WORK_MINUTES = 4 * 60; // 240

// Fixed daily schedule boundaries (minutes from midnight, Asia/Phnom_Penh).
const MORNING_START = 8 * 60; // 08:00
const LUNCH_START = 12 * 60; // 12:00
const AFTERNOON_START = 13 * 60; // 13:00
const DAY_END = 17 * 60; // 17:00
const LUNCH_BREAK_MINUTES = AFTERNOON_START - LUNCH_START; // 60 (12:00-13:00)

function toMinutes(timeStr: string | undefined | null): number | null {
  if (!timeStr) return null;
  // Accept "HH:MM" or "HH:MM AM/PM" or ISO time portion
  const match = timeStr.match(/(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hour = parseInt(match[1], 10);
  const minute = parseInt(match[2], 10);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

function toTimeString(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export interface WorkingHoursResult {
  /** Total working hours as a decimal (e.g., 8.5) */
  totalHours: number;
  /** Total working minutes */
  totalMinutes: number;
  /** Morning session hours (MorningIn to LunchOut) */
  morningHours: number;
  /** Afternoon session hours (AfternoonIn to EndOut) */
  afternoonHours: number;
  /** Lunch break minutes (LunchOut to AfternoonIn) */
  lunchBreakMinutes: number;
  /** Whether attendance is complete (all four scans present) */
  isComplete: boolean;
  /** Whether the day is a legitimate half day (exactly one complete session) */
  isHalfDay: boolean;
  /**
   * Whether the day counts as worked — a full day OR a half day. Use this for
   * display/aggregation gates so a 4-hour half day is not shown as "—".
   */
  isCountable: boolean;
  /** The requirement applied to this day: 480 for a full day, 240 for a half day. */
  requiredWorkMinutes: number;
  /** Missing scan fields */
  missingScans: string[];
  /** Whether any calculated value would be negative (invalid) */
  hasNegative: boolean;
  /** Human-readable status message */
  message: string;
}

/**
 * Calculate working hours from four attendance scans.
 *
 * @param record - Attendance record with morningIn, lunchOut, afternoonIn, endOut
 * @returns WorkingHoursResult with calculated values
 */
export function calculateWorkingHours(record: AttendanceRecord): WorkingHoursResult {
  const morningIn = toMinutes(record.morningIn || record.checkIn);
  // If the employee forgot the lunch check-out, auto-assign 12:00 so the
  // morning session is still counted (the lunch break is 12:00-13:00 anyway).
  const lunchOutRaw = toMinutes(record.lunchOut);
  const lunchOut = lunchOutRaw === null ? LUNCH_START : lunchOutRaw;
  const afternoonIn = toMinutes(record.afternoonIn);
  const endOut = toMinutes(record.endOut || record.checkOut);

  const missingScans: string[] = [];
  if (morningIn === null) missingScans.push("Morning Check-In");
  if (afternoonIn === null) missingScans.push("Afternoon Check-In");
  if (endOut === null) missingScans.push("End-of-Day Check-Out");
  // Lunch check-out is auto-filled to 12:00 when missing, so it is not "missing".

  const isComplete = missingScans.length === 0;

  // Half day: exactly one session has a complete in/out pair and the other
  // session has no scans at all (e.g. 08:00-12:00 only, or 13:00-17:00 only).
  // A session that started but never finished (checked in, no check-out yet)
  // is neither complete nor absent, so it must not be mistaken for a half day.
  const morningSessionComplete = morningIn !== null && lunchOutRaw !== null;
  const afternoonSessionComplete = afternoonIn !== null && endOut !== null;
  const morningSessionStarted = morningIn !== null || lunchOutRaw !== null;
  const afternoonSessionStarted = afternoonIn !== null || endOut !== null;
  const isHalfDay =
    (morningSessionComplete && !afternoonSessionStarted) ||
    (afternoonSessionComplete && !morningSessionStarted);
  const isCountable = isComplete || isHalfDay;
  const requiredWorkMinutes = isHalfDay
    ? HALF_DAY_WORK_MINUTES
    : REQUIRED_WORK_MINUTES;

  let morningHours = 0;
  let afternoonHours = 0;
  let lunchBreakMinutes = 0;
  let hasNegative = false;

  // Morning session clamped to the 08:00-12:00 window.
  if (morningIn !== null && lunchOut !== null) {
    const start = Math.max(morningIn, MORNING_START);
    const end = Math.min(lunchOut, LUNCH_START);
    morningHours = Math.max(0, end - start) / 60;
    if (lunchOut < morningIn) hasNegative = true;
  }

  // Afternoon session clamped to the 13:00-17:00 window.
  if (afternoonIn !== null && endOut !== null) {
    const start = Math.max(afternoonIn, AFTERNOON_START);
    const end = Math.min(endOut, DAY_END);
    afternoonHours = Math.max(0, end - start) / 60;
    if (endOut < afternoonIn) hasNegative = true;
  }

  // Lunch break is a fixed 12:00-13:00 hour, counted only when both lunch scans exist.
  if (lunchOut !== null && afternoonIn !== null) {
    lunchBreakMinutes = LUNCH_BREAK_MINUTES;
  }

  // Never count working hours unless the day is countable. A full day needs all
  // four scans; a half day needs exactly one complete session. Anything else
  // (e.g. checked in but never checked out) must not contribute worked time.
  // A missing lunch check-out is auto-filled to 12:00 above, so it never blocks
  // counting.
  if (!isCountable) {
    morningHours = 0;
    afternoonHours = 0;
    lunchBreakMinutes = 0;
  }

  const totalMinutes = Math.round((morningHours + afternoonHours) * 60);
  const totalHours = totalMinutes / 60;

  let message = "";
  if (isHalfDay) {
    message = `Half day: ${totalHours.toFixed(2)} hours worked (${totalMinutes} minutes).`;
  } else if (!isComplete) {
    message = `Incomplete attendance: missing ${missingScans.join(", ")}.`;
  } else if (hasNegative) {
    message = "Invalid time sequence detected. Please review attendance records.";
  } else if (totalMinutes === 0) {
    message = "No working hours recorded.";
  } else {
    message = `${totalHours.toFixed(2)} hours worked (${totalMinutes} minutes).`;
  }

  return {
    totalHours,
    totalMinutes,
    morningHours,
    afternoonHours,
    lunchBreakMinutes,
    isComplete,
    isHalfDay,
    isCountable,
    requiredWorkMinutes,
    missingScans,
    hasNegative,
    message,
  };
}

/**
 * Format working hours as a human-readable string, always showing hours and
 * minutes (e.g., "8h 0m", "7h 28m", "0h 5m").
 */
export function formatWorkingHours(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${m}m`;
}

/**
 * Format a time value (HH:MM) for display.
 */
export function formatTime(timeStr: string | undefined | null): string {
  if (!timeStr) return "-";
  const minutes = toMinutes(timeStr);
  if (minutes === null) return timeStr;
  return toTimeString(minutes);
}

/**
 * Determine if an attendance record is considered late based on morning check-in time.
 */
export function isLate(morningIn: string | undefined | null, lateAt: string = WORK_RULES.lateAt): boolean {
  const minutes = toMinutes(morningIn);
  const lateThreshold = toMinutes(lateAt);
  if (minutes === null || lateThreshold === null) return false;
  return minutes > lateThreshold;
}

/**
 * Calculate late minutes based on morning check-in time.
 */
export function getLateMinutes(morningIn: string | undefined | null, lateAt: string = WORK_RULES.lateAt): number {
  const minutes = toMinutes(morningIn);
  const lateThreshold = toMinutes(lateAt);
  if (minutes === null || lateThreshold === null) return 0;
  return Math.max(0, minutes - lateThreshold);
}
