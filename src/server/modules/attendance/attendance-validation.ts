// src/server/modules/attendance/attendance-validation.ts
// Event sequence validation for the four-scan attendance state machine.
//
// Required sequence:
//   MORNING_IN -> LUNCH_OUT -> AFTERNOON_IN -> END_OF_DAY_OUT
//
// Each event requires the previous event to be present and not already recorded.

import { AttendanceEventType } from "@prisma/client";

export type AttendanceEventRecord = {
  eventType: AttendanceEventType;
  scannedAt: Date;
}[];

/** The ordered sequence of attendance events. */
export const EVENT_SEQUENCE: AttendanceEventType[] = [
  AttendanceEventType.MORNING_IN,
  AttendanceEventType.LUNCH_OUT,
  AttendanceEventType.AFTERNOON_IN,
  AttendanceEventType.END_OF_DAY_OUT,
];

/** Map each event to its required predecessor (null for the first event). */
export const REQUIRED_PREVIOUS_EVENT: Record<AttendanceEventType, AttendanceEventType | null> = {
  [AttendanceEventType.MORNING_IN]: null,
  [AttendanceEventType.LUNCH_OUT]: AttendanceEventType.MORNING_IN,
  [AttendanceEventType.AFTERNOON_IN]: AttendanceEventType.LUNCH_OUT,
  [AttendanceEventType.END_OF_DAY_OUT]: AttendanceEventType.AFTERNOON_IN,
};

/** Human-readable event labels for error messages. */
export const EVENT_LABELS: Record<AttendanceEventType, string> = {
  [AttendanceEventType.MORNING_IN]: "Morning check-in",
  [AttendanceEventType.LUNCH_OUT]: "Lunch check-out",
  [AttendanceEventType.AFTERNOON_IN]: "Afternoon check-in",
  [AttendanceEventType.END_OF_DAY_OUT]: "End-of-day check-out",
};

/** Error codes returned by the validation layer. */
export enum ScanErrorCode {
  INVALID_TOKEN = "INVALID_TOKEN",
  EXPIRED_TOKEN = "EXPIRED_TOKEN",
  REVOKED_TOKEN = "REVOKED_TOKEN",
  EMPLOYEE_INACTIVE = "EMPLOYEE_INACTIVE",
  NON_WORKING_DAY = "NON_WORKING_DAY",
  INVALID_SCAN_SEQUENCE = "INVALID_SCAN_SEQUENCE",
  DUPLICATE_SCAN = "DUPLICATE_SCAN",
  TIME_POLICY_REJECTED = "TIME_POLICY_REJECTED",
  EMPLOYEE_NOT_FOUND = "EMPLOYEE_NOT_FOUND",
  LOCATION_REJECTED = "LOCATION_REJECTED",
  ON_LEAVE = "ON_LEAVE",
}

/**
 * Determine the next required event type based on events already recorded.
 * Starts from the position of the last recorded event in the sequence,
 * allowing staff to begin their day with any event based on the current time.
 * Returns null if no events are recorded (caller must supply first event based on time)
 * or if all four events are complete.
 */
export function determineNextEvent(
  existingEvents: AttendanceEventRecord
): AttendanceEventType | null {
  const recordedTypes = new Set(existingEvents.map((e) => e.eventType));

  if (recordedTypes.size === 0) {
    return null;
  }

  // Find the last recorded event's position in the sequence
  let lastRecordedIndex = -1;
  for (let i = 0; i < EVENT_SEQUENCE.length; i++) {
    if (recordedTypes.has(EVENT_SEQUENCE[i])) {
      lastRecordedIndex = i;
    }
  }

  // Return the next unrecorded event after the last recorded one
  for (let i = lastRecordedIndex + 1; i < EVENT_SEQUENCE.length; i++) {
    if (!recordedTypes.has(EVENT_SEQUENCE[i])) {
      return EVENT_SEQUENCE[i];
    }
  }

  return null;
}

/**
 * Validate that the requested event is the next required event in the sequence.
 * Returns an error code if the sequence is invalid, or null if valid.
 */
export function validateEventSequence(
  existingEvents: AttendanceEventRecord,
  requestedEvent: AttendanceEventType
): ScanErrorCode | null {
  const nextEvent = determineNextEvent(existingEvents);

  if (nextEvent === null) {
    return ScanErrorCode.DUPLICATE_SCAN; // All events already recorded
  }

  if (nextEvent !== requestedEvent) {
    return ScanErrorCode.INVALID_SCAN_SEQUENCE;
  }

  return null;
}

/**
 * Check if an event type has already been recorded for the day.
 */
export function isEventAlreadyRecorded(
  existingEvents: AttendanceEventRecord,
  eventType: AttendanceEventType
): boolean {
  return existingEvents.some((e) => e.eventType === eventType);
}

/**
 * Get the label for an event type.
 */
export function getEventLabel(eventType: AttendanceEventType): string {
  return EVENT_LABELS[eventType];
}
