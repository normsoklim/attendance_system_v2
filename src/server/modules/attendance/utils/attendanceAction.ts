// src/server/modules/attendance/utils/attendanceAction.ts
// Automatic attendance action selection for the mobile check-in/check-out flow.
//
// The employee presses ONE button. The backend decides which of the four
// attendance events to record based on the current Cambodia time and the
// configured daily schedule:
//
//   morningCheckInTime  -> MORNING_IN      (08:00 - before lunch)
//   lunchCheckOutTime   -> LUNCH_OUT       (12:00 - 13:00 lunch break)
//   LUNCH_WINDOW_END    -> AFTERNOON_IN    (13:00 - before end of day)
//   endOfDayCheckOutTime-> END_OF_DAY_OUT  (17:00 onwards)
//
// The lunch check-out window always closes at 13:00 (the fixed lunch break
// end used by the working-hour calculator), so a 12:00-13:00 scan records a
// LUNCH_OUT and a 13:00-17:00 scan records an AFTERNOON_IN. Leaving for the
// day between 13:00 and 17:00 goes through the early check-out flow, which
// requires a reason.
//
// Before the morning start time no action is available (too early).

import { AttendanceEventType, WorkSchedule } from "@prisma/client";
import { getPhnomPenhMinutes, timeToMinutes } from "./phnomPenhTime";

export type AttendanceAction = AttendanceEventType;

export type AttendanceScheduleTimes = {
  /** Earliest time a morning check-in is accepted (e.g. "07:00"). */
  earlyCheckInStartTime: string;
  morningCheckInTime: string;
  lunchCheckOutTime: string;
  afternoonCheckInTime: string;
  endOfDayCheckOutTime: string;
};

export const DEFAULT_ATTENDANCE_SCHEDULE: AttendanceScheduleTimes = {
  earlyCheckInStartTime: "07:00",
  morningCheckInTime: "08:00",
  lunchCheckOutTime: "12:00",
  afternoonCheckInTime: "13:30",
  endOfDayCheckOutTime: "17:00",
};

/**
 * The lunch check-out window always closes at 13:00.
 *
 * This is the fixed lunch break end used by the working-hour calculator
 * (12:00-13:00 is never counted as worked time), so the LUNCH_OUT window is
 * [lunchCheckOutTime, 13:00) and the AFTERNOON_IN window is [13:00, endOfDay).
 * It intentionally does not follow `afternoonCheckInTime`, which is only used
 * for lateness/display purposes.
 */
export const LUNCH_WINDOW_END_MINUTES = 13 * 60;

/** Human-readable labels for each attendance action. */
export const ATTENDANCE_ACTION_LABELS: Record<AttendanceEventType, string> = {
  [AttendanceEventType.MORNING_IN]: "Morning Check-In",
  [AttendanceEventType.LUNCH_OUT]: "Lunch Check-Out",
  [AttendanceEventType.AFTERNOON_IN]: "Afternoon Check-In",
  [AttendanceEventType.END_OF_DAY_OUT]: "End-of-Day Check-Out",
};

/**
 * Determine which attendance action should be recorded at the given instant.
 * Returns null when the current time is outside all attendance windows
 * (i.e. before the morning check-in opens).
 *
 * When `workSchedule` is AFTERNOON_SHIFT the morning and lunch windows are
 * skipped entirely: an afternoon-shift employee is never asked to record a
 * morning check-in or lunch check-out. When it is MORNING_SHIFT (a half-day
 * morning intern) only the morning check-in and lunch check-out apply, and
 * after the lunch break the shift is complete (no more actions that day).
 */
export function getAttendanceAction(
  date: Date = new Date(),
  schedule: AttendanceScheduleTimes = DEFAULT_ATTENDANCE_SCHEDULE,
  workSchedule: WorkSchedule = WorkSchedule.NORMAL
): AttendanceAction | null {
  const minutes = getPhnomPenhMinutes(date);

  const earlyCheckInStart = timeToMinutes(schedule.earlyCheckInStartTime);
  const lunchStart = timeToMinutes(schedule.lunchCheckOutTime);
  const afternoonStart = LUNCH_WINDOW_END_MINUTES;
  const endOfDayStart = timeToMinutes(schedule.endOfDayCheckOutTime);

  // Afternoon shift: only afternoon check-in and end-of-day check-out apply.
  if (workSchedule === WorkSchedule.AFTERNOON_SHIFT) {
    if (minutes < afternoonStart) return null;
    if (minutes < endOfDayStart) return AttendanceEventType.AFTERNOON_IN;
    return AttendanceEventType.END_OF_DAY_OUT;
  }

  // Morning-only half-day shift: morning check-in then lunch check-out.
  if (workSchedule === WorkSchedule.MORNING_SHIFT) {
    if (minutes < earlyCheckInStart) return null;
    if (minutes < lunchStart) return AttendanceEventType.MORNING_IN;
    if (minutes < afternoonStart) return AttendanceEventType.LUNCH_OUT;
    return null;
  }

  // Morning check-in window opens at earlyCheckInStartTime (e.g. 07:00).
  // Check-ins before morningCheckInTime (08:00) are "Early Checking".
  if (minutes < earlyCheckInStart) return null;
  if (minutes < lunchStart) return AttendanceEventType.MORNING_IN;
  // Lunch check-out is allowed for the whole 12:00-13:00 lunch break.
  if (minutes < afternoonStart) return AttendanceEventType.LUNCH_OUT;
  if (minutes < endOfDayStart) return AttendanceEventType.AFTERNOON_IN;
  return AttendanceEventType.END_OF_DAY_OUT;
}

/**
 * Given the events already recorded today and the current time, determine the
 * next attendance action the employee should take.
 *
 * This mirrors the action that the next button press will record, or null when
 * no action can be recorded right now (before the morning window opens, or the
 * day is complete).
 *
 * Only the current window and later windows are considered: an earlier window
 * that has already passed cannot be recorded (e.g. a 2 PM arrival cannot
 * retroactively record MORNING_IN).
 */
export function getNextAttendanceAction(
  recordedEventTypes: AttendanceEventType[],
  date: Date = new Date(),
  schedule: AttendanceScheduleTimes = DEFAULT_ATTENDANCE_SCHEDULE,
  workSchedule: WorkSchedule = WorkSchedule.NORMAL
): AttendanceAction | null {
  const recorded = new Set(recordedEventTypes);
  const currentAction = getAttendanceAction(date, schedule, workSchedule);

  // Before the morning check-in window opens (or after a half-day shift is
  // complete) no action can be recorded.
  if (!currentAction) return null;

  const sequence: AttendanceEventType[] =
    workSchedule === WorkSchedule.AFTERNOON_SHIFT
      ? [AttendanceEventType.AFTERNOON_IN, AttendanceEventType.END_OF_DAY_OUT]
      : workSchedule === WorkSchedule.MORNING_SHIFT
        ? [AttendanceEventType.MORNING_IN, AttendanceEventType.LUNCH_OUT]
        : [
            AttendanceEventType.MORNING_IN,
            AttendanceEventType.LUNCH_OUT,
            AttendanceEventType.AFTERNOON_IN,
            AttendanceEventType.END_OF_DAY_OUT,
          ];

  // Consider the current window and all later windows in the day.
  const startIndex = sequence.indexOf(currentAction);

  for (let i = startIndex; i < sequence.length; i++) {
    if (!recorded.has(sequence[i])) return sequence[i];
  }

  return null;
}