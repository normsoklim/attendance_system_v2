// src/server/modules/attendance/attendance.service.ts
// Core attendance scanning service.
// Implements the four-scan state machine, event sequence validation,
// time policy enforcement, and transactional event persistence.

import { prisma } from "@/server/database/prisma";
import {
  AttendanceStatus,
  AttendanceEventType,
  LeaveStatus,
  Prisma,
  WorkSchedule,
} from "@prisma/client";
import {
  determineNextEvent,
  getEventLabel,
  ScanErrorCode,
} from "@/server/modules/attendance/attendance-validation";
import { validateAttendanceToken } from "@/server/modules/attendance/attendance-token.service";
import { calculateAttendanceStatus } from "@/server/modules/attendance/attendance-status";
import { evaluateAttendanceRecord } from "@/server/modules/attendance/attendance-evaluation";
import { derivedAttendanceUpdate } from "@/server/modules/attendance/session-status";
import { sendAttendanceAlert } from "@/server/integrations/notifications";
import {
  buildVerifiedAttendanceLocation,
  validateOfficeLocation,
} from "@/server/modules/attendance/utils/office-location";
import { getEventLateAfterMinutes } from "@/server/modules/attendance/utils/attendanceData";
import { LUNCH_WINDOW_END_MINUTES } from "@/server/modules/attendance/utils/attendanceAction";
import { getEffectiveWorkSchedule } from "@/server/modules/attendance/effectiveWorkSchedule";
import {
  formatPhnomPenhTime,
} from "@/server/modules/attendance/utils/phnomPenhTime";

/** Result of a successful scan. */
export interface ScanResult {
  success: true;
  eventType: AttendanceEventType;
  scannedAt: Date;
  attendanceStatus: AttendanceStatus;
  nextEvent: AttendanceEventType | null;
  message: string;
}

/** Result of a failed scan. */
export interface ScanError {
  success: false;
  code: ScanErrorCode;
  message: string;
}

export type ScanResponse = ScanResult | ScanError;

/** Internal wrapper so a scan rule failure can abort the DB transaction. */
class AttendanceScanError extends Error {
  constructor(readonly scanError: ScanError) {
    super(scanError.message);
    this.name = "AttendanceScanError";
  }
}

/**
 * Get the current date in Asia/Phnom_Penh as a YYYY-MM-DD string.
 */
function getPhnomPenhDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Get the current work date in Asia/Phnom_Penh timezone.
 *
 * Stored as midnight Phnom Penh time (`+07:00`) so it matches the records
 * written by the corrections route and the automatic absent detection.
 */
function getPhnomPenhWorkDate(): Date {
  return new Date(`${getPhnomPenhDateString()}T00:00:00+07:00`);
}

/**
 * Get the current time in Asia/Phnom_Penh as minutes since midnight.
 */
function getPhnomPenhMinutes(date: Date = new Date()): number {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value])
  );
  return Number(parts.hour) * 60 + Number(parts.minute);
}

/**
 * Get the active company schedule.
 */
async function getActiveSchedule() {
  const schedule = await prisma.companySchedule.findFirst({
    where: { isActive: true },
  });
  if (!schedule) {
    // Return default schedule if none is active
    return {
      earlyCheckInStartTime: "07:00",
      morningCheckInTime: "08:00",
      lateAfter: "08:15",
      lunchCheckOutTime: "12:00",
      afternoonCheckInTime: "13:30",
      endOfDayCheckOutTime: "17:00",
      absentDetectionTime: "09:00",
      workingDays: "1,2,3,4,5",
      timezone: "Asia/Phnom_Penh",
    };
  }
  return schedule;
}

/**
 * Check if today is a working day according to the schedule.
 */
function isWorkingDay(schedule: { workingDays: string }, date: Date): boolean {
  const phnomPenhWeekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    weekday: "long",
  }).format(date);
  const dayMap: Record<string, number> = {
    Monday: 1,
    Tuesday: 2,
    Wednesday: 3,
    Thursday: 4,
    Friday: 5,
    Saturday: 6,
    Sunday: 0,
  };
  const dayNumber = dayMap[phnomPenhWeekday] ?? 0;
  const workingDays = schedule.workingDays.split(",").map(Number);
  return workingDays.includes(dayNumber);
}

/**
 * Parse a time string (HH:mm) to minutes since midnight.
 */
function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Validate the time policy for a given event.
 * Returns null if the time is acceptable, or a rejection reason if not.
 */
function validateEventTimePolicy(
  eventType: AttendanceEventType,
  scanMinutes: number,
  schedule: {
    morningCheckInTime: string;
    lateAfter: string;
    absentDetectionTime: string;
  }
): { allowed: boolean; reason?: string } {
  const now = scanMinutes;

  switch (eventType) {
    case AttendanceEventType.MORNING_IN: {
      const morningStart = timeToMinutes(schedule.morningCheckInTime); // 08:00 = 480
      const lateAfter = timeToMinutes(schedule.lateAfter); // 08:15 = 495
      const absentCutoff = timeToMinutes(schedule.absentDetectionTime); // 09:00 = 540

      if (now < morningStart) {
        // Before 08:00 - Early, still allowed
        return { allowed: true };
      }
      if (now <= lateAfter) {
        // 08:00-08:15 - On Time, allowed
        return { allowed: true };
      }
      if (now < absentCutoff) {
        // After 08:15 and before 09:00 - Late, allowed
        return { allowed: true };
      }
      // After 09:00 - Late after cutoff, still allowed but flagged
      return { allowed: true };
    }

    case AttendanceEventType.LUNCH_OUT:
    case AttendanceEventType.AFTERNOON_IN:
    case AttendanceEventType.END_OF_DAY_OUT:
      // Time windows for these events are configurable and not yet enforced
      // per the requirements: "The backend should enforce the event order immediately,
      // and the schedule should define the allowed scan windows before production."
      return { allowed: true };

    default:
      return { allowed: true };
  }
}

/**
 * Determine the attendance status label for the scan result message.
 */
function getScanMessage(
  eventType: AttendanceEventType,
  status: AttendanceStatus,
  scanMinutes: number,
  schedule: {
    morningCheckInTime: string;
    lateAfter: string;
  }
): string {
  const label = getEventLabel(eventType);

  if (eventType === AttendanceEventType.MORNING_IN) {
    const lateAfter = timeToMinutes(schedule.lateAfter);
    if (scanMinutes < timeToMinutes(schedule.morningCheckInTime)) {
      return `${label} successful (Early Checking)`;
    }
    if (scanMinutes <= lateAfter) {
      return `${label} successful (On Time)`;
    }
    return `${label} successful (Late)`;
  }

  return `${label} successful`;
}

/** Today's attendance record with the fields used by the scan state machine. */
type AttendanceWithEvents = {
  morningIn: Date | null;
  lunchOut: Date | null;
  afternoonIn: Date | null;
  endOut: Date | null;
  events: { eventType: AttendanceEventType }[];
};

/**
 * Collect the events that are already recorded for today.
 *
 * Both the AttendanceEvent rows and the legacy morningIn/lunchOut/... fields
 * are considered so scans keep working for records created before the event
 * table existed.
 */
function getRecordedEventTypes(attendance: AttendanceWithEvents): Set<AttendanceEventType> {
  const recorded = new Set<AttendanceEventType>(
    attendance.events.map((event) => event.eventType)
  );

  if (attendance.morningIn) recorded.add(AttendanceEventType.MORNING_IN);
  if (attendance.lunchOut) recorded.add(AttendanceEventType.LUNCH_OUT);
  if (attendance.afternoonIn) recorded.add(AttendanceEventType.AFTERNOON_IN);
  if (attendance.endOut) recorded.add(AttendanceEventType.END_OF_DAY_OUT);

  return recorded;
}

function isScanError(value: AttendanceEventType | ScanError): value is ScanError {
  return typeof value === "object" && value !== null && "success" in value;
}

/**
 * Decide which event a scan should record based on real-time windows.
 *
 * Time windows (from company schedule):
 *   - 07:00-12:00  -> MORNING_IN
 *   - 12:00-13:00  -> LUNCH_OUT   (the whole lunch break)
 *   - 13:00-17:00  -> AFTERNOON_IN
 *   - 17:00+       -> END_OF_DAY_OUT
 *
 * The lunch window always closes at 13:00 (the fixed lunch break end), so a
 * 12:00-13:00 scan is a lunch check-out and a 13:00-17:00 scan is an afternoon
 * check-in. Leaving for the day between 13:00 and 17:00 is handled by the
 * early check-out flow, which requires a reason.
 *
 * Returns the event type to record, or a ScanError if the scan is invalid
 * (duplicate, wrong time, or missing required reason for late/early).
 */
function determineEventForScan(
  recorded: Set<AttendanceEventType>,
  scanMinutes: number,
  schedule: {
    earlyCheckInStartTime: string;
    morningCheckInTime: string;
    lateAfter: string;
    lunchCheckOutTime: string;
    afternoonCheckInTime: string;
    endOfDayCheckOutTime: string;
    absentDetectionTime: string;
  },
  workSchedule: WorkSchedule = WorkSchedule.NORMAL,
  category?: "check-in" | "check-out",
  reason?: string
): AttendanceEventType | ScanError {
  // Morning check-in window opens at earlyCheckInStartTime (e.g. 07:00).
  // morningCheckInTime (08:00) remains the Early / On Time boundary.
  const earlyCheckInStart = timeToMinutes(schedule.earlyCheckInStartTime); // 07:00
  const lunchStart = timeToMinutes(schedule.lunchCheckOutTime); // 12:00
  // The lunch break always ends at 13:00, so LUNCH_OUT closes and AFTERNOON_IN
  // opens at 13:00 regardless of the configured afternoonCheckInTime.
  const afternoonStart = LUNCH_WINDOW_END_MINUTES; // 13:00
  const endOfDayStart = timeToMinutes(schedule.endOfDayCheckOutTime); // 17:00

  // Determine the event whose time window currently contains the scan time,
  // constrained by the employee's work schedule. Only this single event may be
  // recorded right now — this is what prevents a second "on time" check-in
  // during the morning window (e.g. a 10:00 scan cannot record AFTERNOON_IN
  // just because MORNING_IN is done).
  let currentWindowEvent: AttendanceEventType;
  if (workSchedule === WorkSchedule.AFTERNOON_SHIFT) {
    if (scanMinutes < afternoonStart) {
      return {
        success: false,
        code: ScanErrorCode.TIME_POLICY_REJECTED,
        message: "Your afternoon shift has not started yet.",
      };
    }
    currentWindowEvent =
      scanMinutes < endOfDayStart
        ? AttendanceEventType.AFTERNOON_IN
        : AttendanceEventType.END_OF_DAY_OUT;
  } else if (workSchedule === WorkSchedule.MORNING_SHIFT) {
    // Half-day morning shift: morning check-in then lunch check-out only.
    if (scanMinutes < earlyCheckInStart) {
      return {
        success: false,
        code: ScanErrorCode.TIME_POLICY_REJECTED,
        message: "No attendance event is active at this time.",
      };
    }
    if (scanMinutes >= afternoonStart) {
      return {
        success: false,
        code: ScanErrorCode.TIME_POLICY_REJECTED,
        message: "Your morning shift is complete for today.",
      };
    }
    currentWindowEvent =
      scanMinutes < lunchStart
        ? AttendanceEventType.MORNING_IN
        : AttendanceEventType.LUNCH_OUT;
  } else if (scanMinutes >= earlyCheckInStart && scanMinutes < lunchStart) {
    currentWindowEvent = AttendanceEventType.MORNING_IN;
  } else if (scanMinutes >= lunchStart && scanMinutes < afternoonStart) {
    currentWindowEvent = AttendanceEventType.LUNCH_OUT;
  } else if (scanMinutes >= afternoonStart && scanMinutes < endOfDayStart) {
    currentWindowEvent = AttendanceEventType.AFTERNOON_IN;
  } else if (scanMinutes >= endOfDayStart) {
    currentWindowEvent = AttendanceEventType.END_OF_DAY_OUT;
  } else {
    // Before the morning check-in window opens.
    return {
      success: false,
      code: ScanErrorCode.TIME_POLICY_REJECTED,
      message: "No attendance event is active at this time.",
    };
  }

  // When a QR category is provided, the scanned QR must authorize the event for
  // the current window. A check-in QR scanned in the afternoon (or a check-out
  // QR scanned in the morning) is rejected because that event is not active now.
  if (category === "check-in") {
    if (
      currentWindowEvent !== AttendanceEventType.MORNING_IN &&
      currentWindowEvent !== AttendanceEventType.AFTERNOON_IN
    ) {
      return {
        success: false,
        code: ScanErrorCode.TIME_POLICY_REJECTED,
        message: "No check-in is active at this time.",
      };
    }
  } else if (category === "check-out") {
    // 13:00-17:00 is the afternoon check-in window, but an employee may still
    // leave for the day early. A check-out QR scanned here records an early
    // END_OF_DAY_OUT and requires a reason (the "permission" to leave early).
    if (currentWindowEvent === AttendanceEventType.AFTERNOON_IN) {
      if (recorded.has(AttendanceEventType.END_OF_DAY_OUT)) {
        return {
          success: false,
          code: ScanErrorCode.DUPLICATE_SCAN,
          message: `${getEventLabel(AttendanceEventType.END_OF_DAY_OUT)} has already been recorded today.`,
        };
      }
      // A missing earlier check-in must NOT block an early check-out. The
      // employee may have started the day on another device, or the record may
      // simply not exist yet — the reason is what authorizes leaving early, so
      // only the reason is required here.
      if (!reason) {
        return {
          success: false,
          code: ScanErrorCode.TIME_POLICY_REJECTED,
          message: "A reason is required to check out early.",
        };
      }
      return AttendanceEventType.END_OF_DAY_OUT;
    }
    if (
      currentWindowEvent !== AttendanceEventType.LUNCH_OUT &&
      currentWindowEvent !== AttendanceEventType.END_OF_DAY_OUT
    ) {
      return {
        success: false,
        code: ScanErrorCode.TIME_POLICY_REJECTED,
        message: "No check-out is active at this time.",
      };
    }
  }

  const candidateEvents: AttendanceEventType[] = [currentWindowEvent];

  // Find the first unrecorded candidate event.
  //
  // IMPORTANT: a missed earlier event must NEVER block a later valid event.
  // The employee is not forced to fabricate a morning check-in or lunch
  // check-out just because they started work in the afternoon. We only skip
  // events that are already recorded and reject duplicates.
  let selectedEvent: AttendanceEventType | null = null;
  for (const event of candidateEvents) {
    if (recorded.has(event)) continue;
    selectedEvent = event;
    break;
  }

  if (!selectedEvent) {
    // All candidate events already recorded today.
    const lastRecorded = candidateEvents.find((e) => recorded.has(e));
    return {
      success: false,
      code: ScanErrorCode.DUPLICATE_SCAN,
      message: `${getEventLabel(lastRecorded!)} has already been recorded today.`,
    };
  }

  // Check if late or early and require reason.
  //
  // A late check-in (morning OR afternoon) needs an explanation. The afternoon
  // Late threshold comes from the shared Afternoon Session rule (Late after
  // 13:30) so every check-in feature classifies it identically.
  const lateAfter = timeToMinutes(schedule.lateAfter);
  const afternoonLateAfter =
    getEventLateAfterMinutes(AttendanceEventType.AFTERNOON_IN) ??
    timeToMinutes(schedule.afternoonCheckInTime);

  let isLateOrEarly = false;
  if (selectedEvent === AttendanceEventType.MORNING_IN && scanMinutes > lateAfter) {
    isLateOrEarly = true;
  }
  if (selectedEvent === AttendanceEventType.AFTERNOON_IN && scanMinutes > afternoonLateAfter) {
    isLateOrEarly = true;
  }
  if (selectedEvent === AttendanceEventType.END_OF_DAY_OUT && scanMinutes < endOfDayStart) {
    isLateOrEarly = true;
  }

  if (isLateOrEarly && !reason) {
    return {
      success: false,
      code: ScanErrorCode.TIME_POLICY_REJECTED,
      message: "A reason is required for late or early attendance.",
    };
  }

  return selectedEvent;
}

/**
 * Main scan entry point for the QR attendance system.
 * The QR token identifies the category (check-in or check-out) and the
 * employee's existing attendance records decide the exact event.
 *
 * Flow:
 *   1. Validate the QR token (expiration, revocation).
 *   2. Identify the employee from the authenticated session.
 *   3. Check today's attendance records.
 *   4. Determine the event to record from the token category and records.
 *   5. Validate the current time against the configured schedule.
 *   6. Save the attendance event transactionally.
 *   7. Return the recorded event and timestamp.
 */
export async function scanAttendance(
  employeeId: string,
  rawToken: string,
  reason?: string,
  category?: "check-in" | "check-out",
  location?: { latitude: number; longitude: number; accuracy?: number }
): Promise<ScanResponse> {
  // 1. Validate the QR token (expiration/revocation)
  const tokenValidation = await validateAttendanceToken(rawToken);
  if (!tokenValidation) {
    return {
      success: false,
      code: ScanErrorCode.INVALID_TOKEN,
      message: "Invalid or expired QR code. Please request a new one.",
    };
  }


  // 2. Check the employee is active
  const user = await prisma.user.findUnique({
    where: { id: employeeId },
    include: { userRoles: { include: { role: true } } },
  });

  if (!user) {
    return {
      success: false,
      code: ScanErrorCode.EMPLOYEE_NOT_FOUND,
      message: "Employee not found.",
    };
  }

  // 3. Validate the reported GPS location against the single allowed office.
  //    A QR scan MUST carry a location — attendance can only be recorded
  //    inside the company geofence. A missing/invalid location is rejected so
  //    the check cannot be bypassed by simply omitting the field.
  if (
    !location ||
    !Number.isFinite(location.latitude) ||
    !Number.isFinite(location.longitude)
  ) {
    return {
      success: false,
      code: ScanErrorCode.LOCATION_REJECTED,
      message:
        "A valid location is required to record attendance. Please enable GPS and try again inside the office.",
    };
  }

  const locationResult = validateOfficeLocation(
    location.latitude,
    location.longitude,
    location.accuracy
  );
  if (!locationResult.ok) {
    // locationResult is narrowed to the failure variant here
    const failureResult = locationResult as { ok: false; code: string; message: string };
    return {
      success: false,
      code: ScanErrorCode.LOCATION_REJECTED,
      message: failureResult.message,
    };
  }

  // 3b. Get today's work date in Phnom Penh time
  const workDate = getPhnomPenhWorkDate();

  // 4. Check if today is a working day
  const schedule = await getActiveSchedule();
  if (!isWorkingDay(schedule, workDate)) {
    return {
      success: false,
      code: ScanErrorCode.NON_WORKING_DAY,
      message: "Today is not a working day.",
    };
  }

  // 4b. Reject attendance if the employee has an approved leave/permission for today.
  const tomorrow = new Date(workDate);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const approvedLeave = await prisma.leaveRequest.findFirst({
    where: {
      userId: employeeId,
      status: LeaveStatus.APPROVED,
      startDate: { lt: tomorrow },
      endDate: { gte: workDate },
    },
  });

  if (approvedLeave) {
    return {
      success: false,
      code: ScanErrorCode.ON_LEAVE,
      message:
        "You are on approved leave today and cannot check in or check out. Please contact HR if this is incorrect.",
    };
  }

  // 5. Current time in Phnom Penh (minutes since midnight)
  const scanMinutes = getPhnomPenhMinutes();
  const workSchedule = await getEffectiveWorkSchedule(employeeId, workDate);

  // 6. Load or create today's attendance record
  let attendance = await prisma.attendance.findUnique({
    where: {
      userId_workDate: {
        userId: employeeId,
        workDate,
      },
    },
    include: { events: true },
  });

  if (!attendance) {
    attendance = (await prisma.attendance.create({
      data: {
        userId: employeeId,
        workDate,
        status: AttendanceStatus.INCOMPLETE,
        workSchedule,
      },
      include: { events: true },
    })) as NonNullable<typeof attendance>;
  }

  // 7. Determine the event to record from today's records and current time
  const recordedEvents = getRecordedEventTypes(attendance);
  const eventToRecord = determineEventForScan(
    recordedEvents,
    scanMinutes,
    schedule,
    workSchedule,
    category,
    reason
  );

  if (isScanError(eventToRecord)) {
    return eventToRecord;
  }

  // 8. Validate the event's time policy
  const timePolicy = validateEventTimePolicy(
    eventToRecord,
    scanMinutes,
    schedule as {
      morningCheckInTime: string;
      lateAfter: string;
      absentDetectionTime: string;
    }
  );
  if (!timePolicy.allowed) {
    return {
      success: false,
      code: ScanErrorCode.TIME_POLICY_REJECTED,
      message: timePolicy.reason ?? "Scan not allowed at this time.",
    };
  }

  // 9. Save the event in a database transaction
  const scannedAt = new Date();

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Re-read attendance events inside the transaction for concurrency safety
      const currentAttendance = await tx.attendance.findUnique({
        where: {
          userId_workDate: {
            userId: employeeId,
            workDate,
          },
        },
        include: { events: true },
      });

      if (!currentAttendance) {
        throw new Error("Attendance record not found");
      }

      // Double-check the event inside the transaction (protects against races)
      const currentRecorded = getRecordedEventTypes(currentAttendance);
      const currentEvent = determineEventForScan(
        currentRecorded,
        scanMinutes,
        schedule,
        workSchedule,
        category,
        reason
      );

      if (isScanError(currentEvent)) {
        throw new AttendanceScanError(currentEvent);
      }

      // Create the attendance event
      const event = await tx.attendanceEvent.create({
        data: {
          attendanceId: currentAttendance.id,
          eventType: currentEvent,
          scannedAt,
        },
      });

      // Update the corresponding field on the Attendance record.
      // Typed as the unchecked input so it can be spread together with the
      // derived-column payload below (the checked/unchecked union cannot be
      // spread without losing the object type).
      const updateData: Prisma.AttendanceUncheckedUpdateInput = {};
      switch (currentEvent) {
        case AttendanceEventType.MORNING_IN:
          updateData.morningIn = scannedAt;
          break;
        case AttendanceEventType.LUNCH_OUT:
          updateData.lunchOut = scannedAt;
          break;
        case AttendanceEventType.AFTERNOON_IN:
          updateData.afternoonIn = scannedAt;
          break;
        case AttendanceEventType.END_OF_DAY_OUT:
          updateData.endOut = scannedAt;
          break;
      }

      // Recalculate attendance status
      const hasMorningIn =
        currentRecorded.has(AttendanceEventType.MORNING_IN) ||
        currentEvent === AttendanceEventType.MORNING_IN;
      const hasLunchOut =
        currentRecorded.has(AttendanceEventType.LUNCH_OUT) ||
        currentEvent === AttendanceEventType.LUNCH_OUT;
      const hasAfternoonIn =
        currentRecorded.has(AttendanceEventType.AFTERNOON_IN) ||
        currentEvent === AttendanceEventType.AFTERNOON_IN;
      const hasEndOfDayOut =
        currentRecorded.has(AttendanceEventType.END_OF_DAY_OUT) ||
        currentEvent === AttendanceEventType.END_OF_DAY_OUT;

      const morningInEvent = currentAttendance.events.find(
        (e) => e.eventType === AttendanceEventType.MORNING_IN
      );
      const morningInTime =
        morningInEvent?.scannedAt ??
        currentAttendance.morningIn ??
        (currentEvent === AttendanceEventType.MORNING_IN ? scannedAt : undefined);

      const status = calculateAttendanceStatus({
        hasMorningIn,
        morningInTime,
        hasLunchOut,
        hasAfternoonIn,
        hasEndOfDayOut,
        lateAfterMinutes: timeToMinutes(schedule.lateAfter),
        absentDetectionMinutes: timeToMinutes(schedule.absentDetectionTime),
        currentTime: scannedAt,
        workSchedule,
      });

      // Store the attendance reason if provided
      if (reason) {
        updateData.note = reason;
      }

      updateData.status = status;

      // Persist the four session statuses and the 8-hour calculation alongside
      // the timestamps they describe. Without this a manually scanned day would
      // keep the schema defaults (all PENDING, isWorkdayComplete = false) and
      // any report filtering on `isWorkdayComplete` would silently miss it.
      const nextScans = {
        morningIn:
          currentAttendance.morningIn ??
          (currentEvent === AttendanceEventType.MORNING_IN ? scannedAt : null),
        lunchOut:
          currentAttendance.lunchOut ??
          (currentEvent === AttendanceEventType.LUNCH_OUT ? scannedAt : null),
        afternoonIn:
          currentAttendance.afternoonIn ??
          (currentEvent === AttendanceEventType.AFTERNOON_IN ? scannedAt : null),
        endOut:
          currentAttendance.endOut ??
          (currentEvent === AttendanceEventType.END_OF_DAY_OUT ? scannedAt : null),
      };

      const evaluation = evaluateAttendanceRecord(nextScans, scannedAt, {
        morningCloseMinutes: timeToMinutes(schedule.lunchCheckOutTime),
        lunchCloseMinutes: LUNCH_WINDOW_END_MINUTES,
        afternoonCloseMinutes: timeToMinutes(schedule.endOfDayCheckOutTime),
        absentDetectionMinutes: timeToMinutes(schedule.absentDetectionTime),
        lateAfterMinutes: timeToMinutes(schedule.lateAfter),
        workSchedule,
        workDate,
      });

      const updatedAttendance = await tx.attendance.update({
        where: { id: currentAttendance.id },
        data: {
          ...updateData,
          workSchedule,
          ...derivedAttendanceUpdate(evaluation, nextScans),
        },
      });

      return { event, attendance: updatedAttendance, status, eventType: currentEvent };
    });

    // 10. Send Telegram notification after transaction commits
    const message = getScanMessage(
      result.eventType,
      result.status,
      scanMinutes,
      schedule as { morningCheckInTime: string; lateAfter: string }
    );

    // Fire-and-forget Telegram notification; failure must not roll back the scan
    // Skip afternoon check-in notification if a morning check-in already exists
    // (only the first check-in of the day notifies).
    const hasMorningIn =
      attendance.morningIn ||
      attendance.events.some((e) => e.eventType === AttendanceEventType.MORNING_IN);
    const shouldNotify =
      result.eventType !== AttendanceEventType.AFTERNOON_IN || !hasMorningIn;

    if (shouldNotify) {
      const actionMap: Record<AttendanceEventType, "morningIn" | "lunchOut" | "afternoonIn" | "endOut"> = {
        [AttendanceEventType.MORNING_IN]: "morningIn",
        [AttendanceEventType.LUNCH_OUT]: "lunchOut",
        [AttendanceEventType.AFTERNOON_IN]: "afternoonIn",
        [AttendanceEventType.END_OF_DAY_OUT]: "endOut",
      };
      // Make it explicit that this scan came from a QR code and whether it was a
      // check-in or check-out, e.g. "QR check-in · On Time".
      const isCheckOut =
        result.eventType === AttendanceEventType.LUNCH_OUT ||
        result.eventType === AttendanceEventType.END_OF_DAY_OUT;
      const qrNote = `QR ${isCheckOut ? "check-out" : "check-in"} · ${message}`;
      sendAttendanceAlert({
        action: actionMap[result.eventType],
        staffName: user.name,
        time: formatPhnomPenhTime(scannedAt),
        date: getPhnomPenhDateString(scannedAt),
        status: result.status,
        note: qrNote,
        source: "qr",
        location: buildVerifiedAttendanceLocation(
          location,
          locationResult.distanceMeters,
          locationResult.nearestName
        ),
      }).catch((err) => {
        console.error("[attendance] Telegram notification failed:", err);
      });
    }

    // Determine next event after this scan
    const updatedNextEvent = determineNextEvent([
      ...attendance.events,
      { eventType: result.eventType, scannedAt },
    ]);

    return {
      success: true,
      eventType: result.eventType,
      scannedAt,
      attendanceStatus: result.status,
      nextEvent: updatedNextEvent,
      message,
    };
  } catch (error) {
    // A rule failure detected inside the transaction (e.g. a race condition)
    if (error instanceof AttendanceScanError) {
      return error.scanError;
    }

    // Handle Prisma unique constraint violation (duplicate scan)
    if (
      error instanceof Error &&
      (error.message.includes("unique") ||
        error.message.includes("Unique") ||
        (error as { code?: string }).code === "P2002")
    ) {
      return {
        success: false,
        code: ScanErrorCode.DUPLICATE_SCAN,
        message: "This attendance event has already been recorded today.",
      };
    }

    console.error("[attendance] scanAttendance failed:", error);
    return {
      success: false,
      code: ScanErrorCode.INVALID_TOKEN,
      message: "Attendance scan failed. Please try again.",
    };
  }
}

/**
 * Get today's attendance record for an employee with events.
 */
export async function getTodayAttendance(employeeId: string) {
  const workDate = getPhnomPenhWorkDate();

  return prisma.attendance.findUnique({
    where: {
      userId_workDate: {
        userId: employeeId,
        workDate,
      },
    },
    include: {
      events: {
        orderBy: { scannedAt: "asc" },
      },
    },
  });
}

/**
 * Get attendance history for an employee.
 */
export async function getAttendanceHistory(
  employeeId: string,
  startDate: Date,
  endDate: Date
) {
  return prisma.attendance.findMany({
    where: {
      userId: employeeId,
      workDate: {
        gte: startDate,
        lte: endDate,
      },
    },
    include: {
      events: {
        orderBy: { scannedAt: "asc" },
      },
    },
    orderBy: { workDate: "desc" },
  });
}

