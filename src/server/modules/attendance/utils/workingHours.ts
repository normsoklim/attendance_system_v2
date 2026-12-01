// src/server/modules/attendance/utils/workingHours.ts
// Automatic working hour calculation using four attendance scans.
//
// Formula:
//   Total Hours = (LunchOut - MorningIn) + (EndOut - AfternoonIn)
//
// Rules:
//   - Calculate working hours automatically from the four scans
//   - Calculate total working minutes
//   - Exclude lunch break (time between LunchOut and AfternoonIn)
//   - Detect incomplete attendance (missing scans)
//   - Avoid negative working hours
//   - Recalculate when an authorized Admin corrects attendance

import type { AttendanceRecord } from "@/shared/types";

export const WORK_RULES = {
  start: "08:00",
  end: "17:00",
  lateAt: "08:01",
} as const;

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
  const lunchOut = toMinutes(record.lunchOut);
  const afternoonIn = toMinutes(record.afternoonIn);
  const endOut = toMinutes(record.endOut || record.checkOut);

  const missingScans: string[] = [];
  if (morningIn === null) missingScans.push("Morning Check-In");
  if (lunchOut === null) missingScans.push("Lunch Check-Out");
  if (afternoonIn === null) missingScans.push("Afternoon Check-In");
  if (endOut === null) missingScans.push("End-of-Day Check-Out");

  const isComplete = missingScans.length === 0;

  let morningHours = 0;
  let afternoonHours = 0;
  let lunchBreakMinutes = 0;
  let hasNegative = false;

  if (morningIn !== null && lunchOut !== null) {
    morningHours = Math.max(0, lunchOut - morningIn) / 60;
    if (lunchOut < morningIn) hasNegative = true;
  }

  if (afternoonIn !== null && endOut !== null) {
    afternoonHours = Math.max(0, endOut - afternoonIn) / 60;
    if (endOut < afternoonIn) hasNegative = true;
  }

  if (lunchOut !== null && afternoonIn !== null) {
    lunchBreakMinutes = Math.max(0, afternoonIn - lunchOut);
  }

  const totalMinutes = Math.round((morningHours + afternoonHours) * 60);
  const totalHours = totalMinutes / 60;

  let message = "";
  if (!isComplete) {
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
    missingScans,
    hasNegative,
    message,
  };
}

/**
 * Format working hours as a human-readable string (e.g., "8h 30m").
 */
export function formatWorkingHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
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
