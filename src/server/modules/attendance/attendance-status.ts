// src/server/modules/attendance/attendance-status.ts
// Daily attendance status calculation based on the four event records.
//
// Statuses:
//   PRESENT   - Morning check-in was on time (<= 08:15)
//   LATE      - Morning check-in was after 08:15
//   ABSENT    - No morning check-in by 09:00
//   INCOMPLETE - Required attendance events are missing
//   ON_LEAVE  - Employee has approved leave
//   HOLIDAY   - Company holiday
//   DAY_OFF   - Non-working day

import { AttendanceStatus, WorkSchedule } from "@prisma/client";

export interface AttendanceStatusInput {
  hasMorningIn: boolean;
  morningInTime?: Date;
  hasLunchOut: boolean;
  hasAfternoonIn: boolean;
  hasEndOfDayOut: boolean;
  lateAfterMinutes: number;
  absentDetectionMinutes: number;
  currentTime?: Date;
}

/**
 * Convert an instant to minutes since midnight in Asia/Phnom_Penh.
 *
 * Using the server's UTC hours here made an on-time morning scan look late
 * (and vice versa) because Cambodia is UTC+7.
 */
function getPhnomPenhMinutes(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}

/**
 * Calculate the daily attendance status from event records and time policy.
 */
export function calculateAttendanceStatus(
  input: AttendanceStatusInput
): AttendanceStatus {
  const now = input.currentTime ?? new Date();

  // If no morning check-in and past absent detection cutoff -> ABSENT
  if (!input.hasMorningIn) {
    const nowMinutes = getPhnomPenhMinutes(now);
    if (nowMinutes >= input.absentDetectionMinutes) {
      return AttendanceStatus.ABSENT;
    }
    // Before cutoff, no morning scan yet -> INCOMPLETE
    return AttendanceStatus.INCOMPLETE;
  }

  // Has morning check-in - determine if late or on time
  if (input.morningInTime) {
    const morningMinutes = getPhnomPenhMinutes(input.morningInTime);
    if (morningMinutes > input.lateAfterMinutes) {
      return AttendanceStatus.LATE;
    }
    return AttendanceStatus.PRESENT;
  }

  // Has morning check-in recorded but no time -> INCOMPLETE
  return AttendanceStatus.INCOMPLETE;
}

export interface MobileAttendanceStatusInput {
  hasMorningIn: boolean;
  morningInTime?: Date | null;
  hasLunchOut: boolean;
  hasAfternoonIn: boolean;
  hasEndOfDayOut: boolean;
  lateAfterMinutes: number;
  absentDetectionMinutes: number;
  currentTime?: Date;
  workSchedule?: WorkSchedule;
}

/**
 * Calculate the daily attendance status for the mobile (GPS) attendance flow.
 *
 * Unlike the QR flow, an employee may legitimately start their day at any
 * window (e.g. first scan at 2 PM records AFTERNOON_IN). Therefore:
 *   - Any recorded event but an incomplete set -> INCOMPLETE (day still valid)
 *   - All required events -> PRESENT, or LATE if the morning check-in was late
 *   - No events yet -> ABSENT after the absent-detection cutoff, else INCOMPLETE
 *
 * For an AFTERNOON_SHIFT schedule only the afternoon check-in and end-of-day
 * check-out are required, and the employee is NEVER marked absent in the
 * morning (the morning is simply not required).
 */
export function calculateMobileAttendanceStatus(
  input: MobileAttendanceStatusInput
): AttendanceStatus {
  const now = input.currentTime ?? new Date();
  const afternoonShift = input.workSchedule === WorkSchedule.AFTERNOON_SHIFT;

  const anyEvent =
    input.hasMorningIn || input.hasLunchOut || input.hasAfternoonIn || input.hasEndOfDayOut;

  // The set of events that are actually required for this schedule.
  const requiredCompleted = afternoonShift
    ? Number(input.hasAfternoonIn) + Number(input.hasEndOfDayOut)
    : Number(input.hasMorningIn) +
      Number(input.hasLunchOut) +
      Number(input.hasAfternoonIn) +
      Number(input.hasEndOfDayOut);
  const requiredTotal = afternoonShift ? 2 : 4;

  // All required events completed.
  if (requiredCompleted >= requiredTotal) {
    if (!afternoonShift && input.morningInTime) {
      const morningMinutes = getPhnomPenhMinutes(input.morningInTime);
      if (morningMinutes > input.lateAfterMinutes) {
        return AttendanceStatus.LATE;
      }
    }
    return AttendanceStatus.PRESENT;
  }

  // Some progress but the required set is not complete yet.
  if (anyEvent) {
    return AttendanceStatus.INCOMPLETE;
  }

  // No events recorded yet.
  // Afternoon-shift employees are never auto-marked absent in real time (their
  // morning is not required); a true full-day absence is handled by the daily
  // absent-detection job.
  if (afternoonShift) {
    return AttendanceStatus.INCOMPLETE;
  }

  if (getPhnomPenhMinutes(now) >= input.absentDetectionMinutes) {
    return AttendanceStatus.ABSENT;
  }
  return AttendanceStatus.INCOMPLETE;
}

/**
 * Determine the status label for display.
 */
export function getStatusLabel(status: AttendanceStatus): string {
  const labels: Record<AttendanceStatus, string> = {
    [AttendanceStatus.PRESENT]: "Present",
    [AttendanceStatus.LATE]: "Late",
    [AttendanceStatus.ABSENT]: "Absent",
    [AttendanceStatus.INCOMPLETE]: "Incomplete",
    [AttendanceStatus.ON_LEAVE]: "On Leave",
    [AttendanceStatus.HOLIDAY]: "Holiday",
    [AttendanceStatus.DAY_OFF]: "Day Off",
    [AttendanceStatus.HALF_DAY]: "Half Day",
    [AttendanceStatus.EARLY_LEAVE]: "Early Leave",
    [AttendanceStatus.JOINED_EVENT]: "Joined Event",
  };
  return labels[status];
}
