// src/server/modules/attendance/attendance-status.ts
// Daily attendance status calculation based on the four event records.
//
// The daily status is now derived from the independent per-session
// evaluation in attendance-evaluation.ts (evaluateAttendance):
//
//   * A valid check-in in EITHER session (morning OR afternoon) makes the
//     overall daily status PRESENT (LATE only when the morning check-in
//     itself was late). A missing morning scan therefore never overrides a
//     valid afternoon check-in (Rule 3), and a missing afternoon scan never
//     overrides a valid morning check-in.
//   * With no check-in at all, the day is ABSENT once the absent-detection
//     cutoff has passed, otherwise INCOMPLETE (still pending).
//   * Session statuses themselves (Morning/Lunch/Afternoon/End-of-Day) are
//     NOT stored in this single daily column — they are derived per session
//     by evaluateAttendance from the scan timestamps.
//
// Statuses:
//   PRESENT   - Morning check-in was on time (or afternoon-only check-in)
//   LATE      - Morning check-in was after the late threshold
//   ABSENT    - No check-in at all by the absent-detection cutoff
//   INCOMPLETE - Day still in progress / no check-in yet
//   ON_LEAVE  - Employee has approved leave
//   HOLIDAY   - Company holiday
//   DAY_OFF   - Non-working day

import { AttendanceStatus, WorkSchedule } from "@prisma/client";
import {
  evaluateAttendance,
  type DailyStatus,
} from "./attendance-evaluation";
export interface AttendanceStatusInput {
  hasMorningIn: boolean;
  morningInTime?: Date;
  hasLunchOut: boolean;
  hasAfternoonIn: boolean;
  hasEndOfDayOut: boolean;
  lateAfterMinutes: number;
  absentDetectionMinutes: number;
  currentTime?: Date;
  workSchedule?: WorkSchedule;
}

/** Map the evaluator's daily status onto the Prisma daily-status enum. */
function toPrismaStatus(daily: DailyStatus): AttendanceStatus {
  switch (daily) {
    case "PRESENT":
      return AttendanceStatus.PRESENT;
    case "LATE":
      return AttendanceStatus.LATE;
    case "ABSENT":
      return AttendanceStatus.ABSENT;
    case "PENDING":
      return AttendanceStatus.INCOMPLETE;
  }
}

/**
 * Build the evaluator session from the boolean presence flags used by the
 * scan services. Only presence (and the morning time, for LATE) matters for
 * the daily status; the placeholder `now` timestamps are never persisted.
 */
function sessionFromFlags(
  input: AttendanceStatusInput | MobileAttendanceStatusInput,
  now: Date,
) {
  return {
    morningCheckIn: input.hasMorningIn
      ? (input.morningInTime ?? now)
      : null,
    lunchCheckOut: input.hasLunchOut ? now : null,
    afternoonCheckIn: input.hasAfternoonIn ? now : null,
    endOfDayCheckOut: input.hasEndOfDayOut ? now : null,
  };
}

/**
 * Calculate the daily attendance status from event records and time policy.
 */
export function calculateAttendanceStatus(
  input: AttendanceStatusInput
): AttendanceStatus {
  const now = input.currentTime ?? new Date();

  // Has morning check-in recorded but no time -> INCOMPLETE (unchanged).
  if (input.hasMorningIn && !input.morningInTime) {
    return AttendanceStatus.INCOMPLETE;
  }

  const evaluation = evaluateAttendance(
    sessionFromFlags(input, now),
    now,
    {
      lateAfterMinutes: input.lateAfterMinutes,
      absentDetectionMinutes: input.absentDetectionMinutes,
      workSchedule: input.workSchedule,
    },
  );

  return toPrismaStatus(evaluation.dailyStatus);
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
 * Sessions are independent (see attendance-evaluation.ts): an employee may
 * legitimately start their day in the afternoon, and that afternoon check-in
 * alone makes the day PRESENT even though the morning session is ABSENT and
 * lunch was NOT_ELIGIBLE. Likewise a morning-only day is PRESENT even if the
 * afternoon scan was missed. The day is only ABSENT when there is no
 * check-in at all past the absent-detection cutoff.
 *
 * For an AFTERNOON_SHIFT schedule only the afternoon check-in and end-of-day
 * check-out apply, and the employee is NEVER marked absent in the morning
 * (the morning is simply not required).
 */
export function calculateMobileAttendanceStatus(
  input: MobileAttendanceStatusInput
): AttendanceStatus {
  const now = input.currentTime ?? new Date();
  const afternoonShift = input.workSchedule === WorkSchedule.AFTERNOON_SHIFT;

  const anyEvent =
    input.hasMorningIn || input.hasLunchOut || input.hasAfternoonIn || input.hasEndOfDayOut;

  const evaluation = evaluateAttendance(
    sessionFromFlags(input, now),
    now,
    {
      lateAfterMinutes: input.lateAfterMinutes,
      absentDetectionMinutes: input.absentDetectionMinutes,
      workSchedule: input.workSchedule,
    },
  );

  // A check-out scan without any check-in is not a worked day, but it is
  // also not an absence — the day is simply incomplete.
  if (
    !input.hasMorningIn &&
    !input.hasAfternoonIn &&
    anyEvent &&
    evaluation.dailyStatus === "ABSENT"
  ) {
    return AttendanceStatus.INCOMPLETE;
  }

  // Afternoon-shift employees are never auto-marked absent in real time
  // (their morning is not required); a true full-day absence is handled by
  // the daily absent-detection job.
  if (afternoonShift && evaluation.dailyStatus === "ABSENT") {
    return AttendanceStatus.INCOMPLETE;
  }

  return toPrismaStatus(evaluation.dailyStatus);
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
