// src/server/modules/attendance/utils/attendanceSchedule.ts
// Work-schedule-aware attendance rules.
//
// This module separates WHAT an employee did (attendance events) from WHETHER
// they were expected to work during a period (work schedule). It provides:
//   - which events are required for a given work schedule,
//   - the time window (deadline) of each event,
//   - the per-event status: Completed / Missed / Not Required / Pending,
//   - resolution of the effective work schedule for a specific day.
//
// Design rules (per company policy):
//   - A missed earlier event NEVER blocks a later valid event.
//   - Afternoon-shift employees are not marked absent for the morning.
//   - An event is only "Missed" after its window (deadline) has passed.

import { AttendanceEventType, WorkSchedule } from "@prisma/client";
import { getPhnomPenhMinutes, timeToMinutes } from "./phnomPenhTime";
import {
  LUNCH_WINDOW_END_MINUTES,
  type AttendanceScheduleTimes,
} from "./attendanceAction";

/** Ordered sequence of all attendance events in a day. */
export const EVENT_SEQUENCE: AttendanceEventType[] = [
  AttendanceEventType.MORNING_IN,
  AttendanceEventType.LUNCH_OUT,
  AttendanceEventType.AFTERNOON_IN,
  AttendanceEventType.END_OF_DAY_OUT,
];

/** Per-event display status. */
export type AttendanceEventStatus =
  | "COMPLETED"
  | "MISSED"
  | "NOT_REQUIRED"
  | "PENDING";

/** Human-readable labels for each event. */
export const EVENT_LABELS: Record<AttendanceEventType, string> = {
  [AttendanceEventType.MORNING_IN]: "Morning Check-In",
  [AttendanceEventType.LUNCH_OUT]: "Lunch Check-Out",
  [AttendanceEventType.AFTERNOON_IN]: "Afternoon Check-In",
  [AttendanceEventType.END_OF_DAY_OUT]: "End-of-Day Check-Out",
};

/** Human-readable labels for each work schedule. */
export const WORK_SCHEDULE_LABELS: Record<WorkSchedule, string> = {
  [WorkSchedule.NORMAL]: "Normal Working Day",
  [WorkSchedule.AFTERNOON_SHIFT]: "Afternoon Shift",
  [WorkSchedule.EARLY]: "Early Shift",
  [WorkSchedule.MORNING_SHIFT]: "Morning Shift (Half Day)",
};

/**
 * Which events are required for a given work schedule.
 *   NORMAL          -> all four events (morning + afternoon).
 *   AFTERNOON_SHIFT -> only afternoon check-in + end-of-day check-out.
 *   MORNING_SHIFT   -> only morning check-in + lunch check-out.
 */
export function getRequiredEvents(workSchedule: WorkSchedule): AttendanceEventType[] {
  if (workSchedule === WorkSchedule.AFTERNOON_SHIFT) {
    return [AttendanceEventType.AFTERNOON_IN, AttendanceEventType.END_OF_DAY_OUT];
  }
  if (workSchedule === WorkSchedule.MORNING_SHIFT) {
    return [AttendanceEventType.MORNING_IN, AttendanceEventType.LUNCH_OUT];
  }
  return [...EVENT_SEQUENCE];
}

/**
 * The half-open time window [start, end) in minutes-since-midnight during
 * which an event can be recorded. `end` is the event's deadline: after it the
 * event is considered missed (if still unrecorded).
 *   MORNING_IN     [08:00, 12:00)
 *   LUNCH_OUT      [12:00, 13:00)
 *   AFTERNOON_IN   [13:00, 17:00)
 *   END_OF_DAY_OUT [17:00, 24:00)
 */
export function getEventWindow(
  eventType: AttendanceEventType,
  schedule: AttendanceScheduleTimes
): { start: number; end: number } {
  const earlyCheckInStart = timeToMinutes(schedule.earlyCheckInStartTime);
  const lunchStart = timeToMinutes(schedule.lunchCheckOutTime);
  // The lunch break always ends at 13:00, so LUNCH_OUT closes and AFTERNOON_IN
  // opens at 13:00 regardless of the configured afternoonCheckInTime.
  const afternoonStart = LUNCH_WINDOW_END_MINUTES;
  const endOfDayStart = timeToMinutes(schedule.endOfDayCheckOutTime);

  switch (eventType) {
    // Morning check-in window opens at earlyCheckInStartTime (e.g. 07:00).
    case AttendanceEventType.MORNING_IN:
      return { start: earlyCheckInStart, end: lunchStart };
    case AttendanceEventType.LUNCH_OUT:
      return { start: lunchStart, end: afternoonStart };
    case AttendanceEventType.AFTERNOON_IN:
      return { start: afternoonStart, end: endOfDayStart };
    case AttendanceEventType.END_OF_DAY_OUT:
    default:
      // End-of-day has no hard same-day deadline; it stays Pending until recorded.
      return { start: endOfDayStart, end: 24 * 60 };
  }
}

/** A single event's computed status for display. */
export type AttendanceEventStatusEntry = {
  eventType: AttendanceEventType;
  status: AttendanceEventStatus;
  required: boolean;
  recordedAt: Date | null;
  windowStart: string;
  windowEnd: string;
};

/**
 * Compute the status of every event for a day.
 *
 * Rules:
 *   - Recorded event                       -> COMPLETED
 *   - Not required by the work schedule    -> NOT_REQUIRED
 *   - Required, deadline (window end) past -> MISSED
 *   - Required, deadline not yet reached   -> PENDING (upcoming or current)
 */
export function computeEventStatuses(params: {
  workSchedule: WorkSchedule;
  recordedEventTypes: AttendanceEventType[];
  recordedAtByEvent?: Partial<Record<AttendanceEventType, Date>>;
  schedule: AttendanceScheduleTimes;
  now?: Date;
}): AttendanceEventStatusEntry[] {
  const { workSchedule, recordedEventTypes, recordedAtByEvent, schedule } = params;
  const nowMinutes = getPhnomPenhMinutes(params.now ?? new Date());
  const recorded = new Set(recordedEventTypes);
  const required = new Set(getRequiredEvents(workSchedule));

  return EVENT_SEQUENCE.map((eventType) => {
    const window = getEventWindow(eventType, schedule);
    const isRecorded = recorded.has(eventType);
    const isRequired = required.has(eventType);

    let status: AttendanceEventStatus;
    if (isRecorded) {
      status = "COMPLETED";
    } else if (!isRequired) {
      status = "NOT_REQUIRED";
    } else if (nowMinutes >= window.end) {
      status = "MISSED";
    } else {
      status = "PENDING";
    }

    return {
      eventType,
      status,
      required: isRequired,
      recordedAt: recordedAtByEvent?.[eventType] ?? null,
      windowStart: minutesToLabel(window.start),
      windowEnd: minutesToLabel(window.end),
    };
  });
}

/**
 * The current actionable event: the required, unrecorded event whose window
 * contains `now`. Returns null when no event can be recorded right now.
 */
export function getCurrentAction(params: {
  workSchedule: WorkSchedule;
  recordedEventTypes: AttendanceEventType[];
  schedule: AttendanceScheduleTimes;
  now?: Date;
}): AttendanceEventType | null {
  const { workSchedule, recordedEventTypes, schedule } = params;
  const nowMinutes = getPhnomPenhMinutes(params.now ?? new Date());
  const recorded = new Set(recordedEventTypes);
  const required = new Set(getRequiredEvents(workSchedule));

  for (const eventType of EVENT_SEQUENCE) {
    if (!required.has(eventType) || recorded.has(eventType)) continue;
    const window = getEventWindow(eventType, schedule);
    if (nowMinutes >= window.start && nowMinutes < window.end) {
      return eventType;
    }
  }
  return null;
}

/**
 * The next upcoming required event that is not yet recorded (for display, e.g.
 * "Next: End-of-Day Check-Out at 17:00"). Returns null when nothing is pending.
 */
export function getNextUpcomingEvent(params: {
  workSchedule: WorkSchedule;
  recordedEventTypes: AttendanceEventType[];
  schedule: AttendanceScheduleTimes;
  now?: Date;
}): AttendanceEventType | null {
  const { workSchedule, recordedEventTypes, schedule } = params;
  const nowMinutes = getPhnomPenhMinutes(params.now ?? new Date());
  const recorded = new Set(recordedEventTypes);
  const required = new Set(getRequiredEvents(workSchedule));

  for (const eventType of EVENT_SEQUENCE) {
    if (!required.has(eventType) || recorded.has(eventType)) continue;
    const window = getEventWindow(eventType, schedule);
    if (nowMinutes < window.start) {
      return eventType;
    }
  }
  return null;
}

/** Convert minutes-since-midnight to a zero-padded "HH:mm" label. */
function minutesToLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}