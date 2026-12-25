// src/server/modules/attendance/quick-attendance.service.ts
// Quick check-in / check-out service.
//
// Lets an employee record attendance with ONE tap — no QR scan, no face scan.
// The backend decides which of the four attendance events to record based on the
// current Phnom Penh time and the employee's existing records for today.
//
// This mirrors the mobile GPS flow (recordMobileAttendance) but without a GPS
// requirement, so it can be used from the dashboard attendance screen. The
// recorded event is a normal AttendanceEvent (method = QUICK) so duplicate
// detection, reports, the face-recognition flow and Telegram alerts all keep
// working.

import {
  AttendanceEventType,
  AttendanceMethod,
  AttendanceStatus,
  LeaveStatus,
  Prisma,
  RoleName,
  WorkSchedule,
} from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { sendAttendanceAlert } from "@/server/integrations/notifications";
import { calculateAttendanceStatus } from "./attendance-status";
import { evaluateAttendanceRecord } from "./attendance-evaluation";
import { derivedAttendanceUpdate } from "./session-status";
import { getEffectiveWorkSchedule } from "./effectiveWorkSchedule";
import {
  ATTENDANCE_ACTION_LABELS,
  type AttendanceScheduleTimes,
  DEFAULT_ATTENDANCE_SCHEDULE,
  LUNCH_WINDOW_END_MINUTES,
} from "./utils/attendanceAction";
import {
  formatPhnomPenhTime,
  getPhnomPenhDateString,
  getPhnomPenhMinutes,
  getPhnomPenhWorkDate,
  timeToMinutes,
} from "./utils/phnomPenhTime";
import { getEventLateAfterMinutes } from "./utils/attendanceData";
import {
  buildVerifiedAttendanceLocation,
  validateOfficeLocation,
} from "./utils/office-location";

/** Error codes returned by the quick-attendance endpoint. */
export enum QuickAttendanceErrorCode {
  UNAUTHORIZED = "UNAUTHORIZED",
  EMPLOYEE_NOT_FOUND = "EMPLOYEE_NOT_FOUND",
  ACCOUNT_INACTIVE = "ACCOUNT_INACTIVE",
  NON_WORKING_DAY = "NON_WORKING_DAY",
  NO_ACTION = "NO_ACTION",
  ALREADY_RECORDED = "ALREADY_RECORDED",
  ON_LEAVE = "ON_LEAVE",
  REASON_REQUIRED = "REASON_REQUIRED",
  CONFLICT = "CONFLICT",
  INTERNAL_ERROR = "INTERNAL_ERROR",
  LOCATION_REJECTED = "LOCATION_REJECTED",
}

export type QuickAttendanceSuccess = {
  success: true;
  message: string;
  data: {
    eventType: AttendanceEventType;
    scannedAt: string;
    status: AttendanceStatus;
  };
};

export type QuickAttendanceFailure = {
  success: false;
  code: QuickAttendanceErrorCode;
  message: string;
};

export type QuickAttendanceResult = QuickAttendanceSuccess | QuickAttendanceFailure;

export type QuickAttendanceInput = {
  employeeId: string;
  /**
   * Which half of the day the employee is acting on:
   *   "check-in"  -> MORNING_IN or AFTERNOON_IN (whichever is next)
   *   "check-out" -> LUNCH_OUT or END_OF_DAY_OUT (whichever is next)
   */
  intent: "check-in" | "check-out";
  location?: { latitude: number; longitude: number; accuracy?: number };
  /**
   * Explanation for a late morning/afternoon check-in. Required by the server
   * when the recorded event is a late check-in; the client prompts the employee
   * to choose or type a reason before sending it.
   */
  reason?: string;
};

/** Roles allowed to record their own attendance. */
const EMPLOYEE_ROLES: RoleName[] = [
  RoleName.STAFF,
  RoleName.HR,
  RoleName.INTERNSHIP,
  RoleName.NOT_YET_ROLE,
  RoleName.SUPER_ADMIN,
  RoleName.BOSS,
  RoleName.ADMIN,
];

/** Internal error that aborts the DB transaction with a clean API response. */
class QuickAttendanceError extends Error {
  constructor(
    readonly code: QuickAttendanceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "QuickAttendanceError";
  }
}

function failure(
  code: QuickAttendanceErrorCode,
  message: string,
): QuickAttendanceFailure {
  return { success: false, code, message };
}

function getEmployeeRoleName(
  user: { userRoles: { role: { name: RoleName } }[] } | null,
): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

/** Load the active company schedule, falling back to sensible defaults. */
async function getSchedule(): Promise<
  AttendanceScheduleTimes & {
    lateAfter: string;
    absentDetectionTime: string;
    workingDays: string;
  }
> {
  const schedule = await prisma.companySchedule.findFirst({
    where: { isActive: true },
  });

  if (!schedule) {
    return {
      ...DEFAULT_ATTENDANCE_SCHEDULE,
      lateAfter: "08:15",
      absentDetectionTime: "09:00",
      workingDays: "1,2,3,4,5",
    };
  }

  return {
    earlyCheckInStartTime: (schedule as unknown as { earlyCheckInStartTime: string }).earlyCheckInStartTime,
    morningCheckInTime: schedule.morningCheckInTime,
    lunchCheckOutTime: schedule.lunchCheckOutTime,
    afternoonCheckInTime: schedule.afternoonCheckInTime,
    endOfDayCheckOutTime: schedule.endOfDayCheckOutTime,
    lateAfter: schedule.lateAfter,
    absentDetectionTime: schedule.absentDetectionTime,
    workingDays: schedule.workingDays,
  };
}

/** Check whether the given Phnom Penh work date is a configured working day. */
function isWorkingDay(workingDays: string, workDate: Date): boolean {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    weekday: "long",
  }).format(workDate);

  const dayMap: Record<string, number> = {
    Monday: 1,
    Tuesday: 2,
    Wednesday: 3,
    Thursday: 4,
    Friday: 5,
    Saturday: 6,
    Sunday: 0,
  };

  const dayNumber = dayMap[weekday] ?? 0;
  return workingDays
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value))
    .includes(dayNumber);
}

/** Collect the events already recorded today (events table + legacy fields). */
function getRecordedEventTypes(attendance: {
  morningIn: Date | null;
  lunchOut: Date | null;
  afternoonIn: Date | null;
  endOut: Date | null;
  events: { eventType: AttendanceEventType }[];
}): Set<AttendanceEventType> {
  const recorded = new Set<AttendanceEventType>(
    attendance.events.map((event) => event.eventType),
  );
  if (attendance.morningIn) recorded.add(AttendanceEventType.MORNING_IN);
  if (attendance.lunchOut) recorded.add(AttendanceEventType.LUNCH_OUT);
  if (attendance.afternoonIn) recorded.add(AttendanceEventType.AFTERNOON_IN);
  if (attendance.endOut) recorded.add(AttendanceEventType.END_OF_DAY_OUT);
  return recorded;
}

/**
 * Decide which event a quick action should record.
 *
 * The event is constrained to the CURRENT time window so an employee cannot
 * record a second "on time" check-in during the 08:00-12:00 morning window
 * (e.g. a 10:00 quick check-in cannot record AFTERNOON_IN just because
 * MORNING_IN is already done). The intent must match the current window's
 * category (check-in vs check-out).
 *
 * Returns the current-window event if it matches the intent and is not yet
 * recorded, otherwise null.
 */
function determineQuickEvent(
  recorded: Set<AttendanceEventType>,
  intent: "check-in" | "check-out",
  scanMinutes: number,
  schedule: AttendanceScheduleTimes,
  workSchedule: WorkSchedule = WorkSchedule.NORMAL,
): AttendanceEventType | null {
  // Morning check-in window opens at earlyCheckInStartTime (e.g. 07:00).
  // morningCheckInTime (08:00) remains the Early / On Time boundary.
  const earlyCheckInStart = timeToMinutes(schedule.earlyCheckInStartTime); // 07:00
  const lunchStart = timeToMinutes(schedule.lunchCheckOutTime); // 12:00
  // The lunch break always ends at 13:00, so LUNCH_OUT closes and AFTERNOON_IN
  // opens at 13:00 regardless of the configured afternoonCheckInTime.
  const afternoonStart = LUNCH_WINDOW_END_MINUTES; // 13:00
  const endOfDayStart = timeToMinutes(schedule.endOfDayCheckOutTime); // 17:00

  let currentWindowEvent: AttendanceEventType | null;
  if (workSchedule === WorkSchedule.AFTERNOON_SHIFT) {
    if (scanMinutes < afternoonStart) return null;
    currentWindowEvent =
      scanMinutes < endOfDayStart
        ? AttendanceEventType.AFTERNOON_IN
        : AttendanceEventType.END_OF_DAY_OUT;
  } else if (workSchedule === WorkSchedule.MORNING_SHIFT) {
    if (scanMinutes < earlyCheckInStart || scanMinutes >= afternoonStart) return null;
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
    currentWindowEvent = null;
  }

  if (!currentWindowEvent) return null;

  // The current window's event must belong to the requested intent category.
  const isCheckInEvent =
    currentWindowEvent === AttendanceEventType.MORNING_IN ||
    currentWindowEvent === AttendanceEventType.AFTERNOON_IN;
  if (intent === "check-in" && !isCheckInEvent) return null;
  if (intent === "check-out" && isCheckInEvent) return null;

  // Already recorded -> no duplicate allowed in this window.
  if (recorded.has(currentWindowEvent)) return null;

  return currentWindowEvent;
}

function mapEventTypeToTelegramAction(
  eventType: AttendanceEventType,
): "morningIn" | "lunchOut" | "afternoonIn" | "endOut" {
  switch (eventType) {
    case AttendanceEventType.MORNING_IN:
      return "morningIn";
    case AttendanceEventType.LUNCH_OUT:
      return "lunchOut";
    case AttendanceEventType.AFTERNOON_IN:
      return "afternoonIn";
    case AttendanceEventType.END_OF_DAY_OUT:
    default:
      return "endOut";
  }
}

/**
 * Record one quick attendance action for an employee.
 *
 * All business rules live here; the route only authenticates and forwards the
 * employee's intent.
 */
export async function recordQuickAttendance(
  input: QuickAttendanceInput,
): Promise<QuickAttendanceResult> {
  const { employeeId, intent, reason } = input;
  const trimmedReason = reason?.trim();

  // 1. Identify the employee and verify the account is active.
  const user = await prisma.user.findUnique({
    where: { id: employeeId },
    include: { userRoles: { include: { role: true } } },
  });

  if (!user) {
    return failure(QuickAttendanceErrorCode.EMPLOYEE_NOT_FOUND, "Employee not found.");
  }

  const roleName = getEmployeeRoleName(user);
  if (!roleName || !EMPLOYEE_ROLES.includes(roleName)) {
    return failure(
      QuickAttendanceErrorCode.ACCOUNT_INACTIVE,
      "Only active employee accounts can record attendance.",
    );
  }

  // 2. Validate the reported GPS location against the single allowed office.
  //    A quick check-in/out MUST carry a location — attendance can only be
  //    recorded inside the company geofence. A missing/invalid location is
  //    rejected so the check cannot be bypassed by omitting the field (or when
  //    the device fails to report GPS).
  if (
    !input.location ||
    !Number.isFinite(input.location.latitude) ||
    !Number.isFinite(input.location.longitude)
  ) {
    return failure(
      QuickAttendanceErrorCode.LOCATION_REJECTED,
      "A valid location is required to record attendance. Please enable GPS and try again inside the office.",
    );
  }

  const locationResult = validateOfficeLocation(
    input.location.latitude,
    input.location.longitude,
    input.location.accuracy
  );
  if (!locationResult.ok) {
    const failureResult = locationResult as { ok: false; code: string; message: string };
    return failure(
      QuickAttendanceErrorCode.LOCATION_REJECTED,
      failureResult.message,
    );
  }

  // 3. Load the schedule and confirm today is a working day.
  const schedule = await getSchedule();
  const workDate = getPhnomPenhWorkDate();

  if (!isWorkingDay(schedule.workingDays, workDate)) {
    return failure(
      QuickAttendanceErrorCode.NON_WORKING_DAY,
      "Today is not a working day according to the company schedule.",
    );
  }

  // Reject attendance if the employee has an approved leave/permission for today.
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
    return failure(
      QuickAttendanceErrorCode.ON_LEAVE,
      "You are on approved leave today and cannot check in or check out. Please contact HR if this is incorrect."
    );
  }

  const workSchedule = await getEffectiveWorkSchedule(employeeId, workDate);
  const scannedAt = new Date();

  // 3. Persist the event transactionally (with a retry on serialization conflicts).
  const MAX_ATTEMPTS = 2;
  let lastConflict: unknown = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const result = await prisma.$transaction(
        async (tx) => {
          // Find or create today's attendance record.
          let attendance = await tx.attendance.findUnique({
            where: { userId_workDate: { userId: employeeId, workDate } },
            include: { events: true },
          });

          if (!attendance) {
            attendance = await tx.attendance.create({
              data: {
                userId: employeeId,
                workDate,
                status: AttendanceStatus.INCOMPLETE,
                workSchedule,
              },
              include: { events: true },
            });
          }

          // Decide which event to record from the intent + existing records.
          // The event is constrained to the current time window so a second
          // "on time" check-in cannot be recorded during the morning window.
          const recorded = getRecordedEventTypes(attendance);
          const scanMinutes = getPhnomPenhMinutes(scannedAt);
          const action = determineQuickEvent(recorded, intent, scanMinutes, schedule, workSchedule);

          if (!action) {
            if (
              workSchedule === WorkSchedule.MORNING_SHIFT &&
              scanMinutes >= LUNCH_WINDOW_END_MINUTES
            ) {
              throw new QuickAttendanceError(
                QuickAttendanceErrorCode.NO_ACTION,
                "Your morning shift is complete for today.",
              );
            }
            if (
              workSchedule === WorkSchedule.AFTERNOON_SHIFT &&
              scanMinutes < LUNCH_WINDOW_END_MINUTES
            ) {
              throw new QuickAttendanceError(
                QuickAttendanceErrorCode.NO_ACTION,
                "Your afternoon shift has not started yet.",
              );
            }
            // 13:00-17:00 is the afternoon check-in window, so a check-out tap
            // here has no normal event to record. Leaving for the day early is
            // handled by the early check-out flow (which requires a reason), so
            // point the caller there instead of claiming they already checked out.
            const isAfternoonWindow =
              scanMinutes >= LUNCH_WINDOW_END_MINUTES &&
              scanMinutes < timeToMinutes(schedule.endOfDayCheckOutTime);
            if (intent === "check-out" && isAfternoonWindow) {
              throw new QuickAttendanceError(
                QuickAttendanceErrorCode.NO_ACTION,
                "It is not the end of the day yet. To leave early, use the early check-out option and provide a reason.",
              );
            }

            throw new QuickAttendanceError(
              QuickAttendanceErrorCode.ALREADY_RECORDED,
              intent === "check-in"
                ? "You have already checked in today."
                : "You have already checked out today.",
            );
          }

          // A late morning OR afternoon check-in must include a reason. The client
          // prompts the employee to choose/type one; reject the request if it is
          // missing so a late arrival is always explained. The afternoon Late
          // threshold comes from the shared Afternoon Session rule (Late after
          // 13:30) so every check-in feature classifies it identically.
          const lateAfterMinutes = timeToMinutes(schedule.lateAfter);
          const afternoonLateAfterMinutes =
            getEventLateAfterMinutes(AttendanceEventType.AFTERNOON_IN) ??
            timeToMinutes(schedule.afternoonCheckInTime);

          const isLateMorningIn =
            action === AttendanceEventType.MORNING_IN && scanMinutes > lateAfterMinutes;
          const isLateAfternoonIn =
            action === AttendanceEventType.AFTERNOON_IN && scanMinutes > afternoonLateAfterMinutes;

          if ((isLateMorningIn || isLateAfternoonIn) && !trimmedReason) {
            throw new QuickAttendanceError(
              QuickAttendanceErrorCode.REASON_REQUIRED,
              isLateAfternoonIn
                ? "A reason is required for a late afternoon check-in."
                : "A reason is required for a late morning check-in.",
            );
          }

          // Create the attendance event. A quick action is a deliberate tap on
          // the dashboard, not a QR scan, so it gets its own method — this is
          // what lets reports tell "scanned the office code" apart from "pressed
          // the quick button".
          const event = await tx.attendanceEvent.create({
            data: {
              attendanceId: attendance.id,
              eventType: action,
              scannedAt,
              method: AttendanceMethod.QUICK,
            },
          });

          // Merge the new event into the in-memory timestamps.
          const morningIn =
            action === AttendanceEventType.MORNING_IN ? scannedAt : attendance.morningIn;
          const lunchOut =
            action === AttendanceEventType.LUNCH_OUT ? scannedAt : attendance.lunchOut;
          const afternoonIn =
            action === AttendanceEventType.AFTERNOON_IN ? scannedAt : attendance.afternoonIn;
          const endOut =
            action === AttendanceEventType.END_OF_DAY_OUT ? scannedAt : attendance.endOut;

          const recordedEventTypes = [
            ...attendance.events.map((existing) => existing.eventType),
            action,
          ];

          // Recalculate the daily status.
          const status = calculateAttendanceStatus({
            hasMorningIn: recordedEventTypes.includes(AttendanceEventType.MORNING_IN),
            morningInTime: morningIn,
            hasLunchOut: recordedEventTypes.includes(AttendanceEventType.LUNCH_OUT),
            hasAfternoonIn: recordedEventTypes.includes(AttendanceEventType.AFTERNOON_IN),
            hasEndOfDayOut: recordedEventTypes.includes(AttendanceEventType.END_OF_DAY_OUT),
            lateAfterMinutes: timeToMinutes(schedule.lateAfter),
            absentDetectionMinutes: timeToMinutes(schedule.absentDetectionTime),
            currentTime: scannedAt,
            workSchedule,
          });

          // Persist the four session statuses and the 8-hour calculation so a
          // quick scan is stored exactly like a QR/GPS scan.
          const evaluation = evaluateAttendanceRecord(
            { morningIn, lunchOut, afternoonIn, endOut },
            scannedAt,
            {
              morningCloseMinutes: timeToMinutes(schedule.lunchCheckOutTime),
              lunchCloseMinutes: LUNCH_WINDOW_END_MINUTES,
              afternoonCloseMinutes: timeToMinutes(schedule.endOfDayCheckOutTime),
              absentDetectionMinutes: timeToMinutes(schedule.absentDetectionTime),
              lateAfterMinutes: timeToMinutes(schedule.lateAfter),
              workSchedule,
              workDate,
            },
          );

          const updatedAttendance = await tx.attendance.update({
            where: { id: attendance.id },
            data: {
              morningIn,
              lunchOut,
              afternoonIn,
              endOut,
              status,
              workSchedule,
              // Persist the late check-in explanation so it appears in reports.
              ...(trimmedReason ? { note: trimmedReason } : {}),
              ...derivedAttendanceUpdate(evaluation, {
                morningIn,
                lunchOut,
                afternoonIn,
                endOut,
              }),
            },
          });

          return { event, status, recordedEventTypes };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

      // 4. Send the Telegram notification after the transaction commits.
      // Skip afternoon check-in notification if a morning check-in already exists
      // (only the first check-in of the day notifies).
      const hasMorningIn = result.recordedEventTypes.includes(
        AttendanceEventType.MORNING_IN,
      );
      const shouldNotify =
        result.event.eventType !== AttendanceEventType.AFTERNOON_IN || !hasMorningIn;

      const label = ATTENDANCE_ACTION_LABELS[result.event.eventType];

      if (shouldNotify) {
        sendAttendanceAlert({
          action: mapEventTypeToTelegramAction(result.event.eventType),
          staffName: user.name,
          time: formatPhnomPenhTime(result.event.scannedAt),
          date: getPhnomPenhDateString(result.event.scannedAt),
          status: result.status.toLowerCase(),
          note: `${label} recorded (quick check-in/out).`,
          source: "quick",
          location: buildVerifiedAttendanceLocation(
            input.location,
            locationResult.distanceMeters,
            locationResult.nearestName
          ),
        }).catch((error) => {
          console.error("[quick-attendance] Telegram notification failed:", error);
        });
      }

      return {
        success: true,
        message: `${label} recorded successfully.`,
        data: {
          eventType: result.event.eventType,
          scannedAt: result.event.scannedAt.toISOString(),
          status: result.status,
        },
      };
    } catch (error) {
      if (error instanceof QuickAttendanceError) {
        return failure(error.code, error.message);
      }

      // Prisma unique constraint violation -> duplicate event.
      if (
        error instanceof Error &&
        ((error as { code?: string }).code === "P2002" ||
          error.message.includes("Unique constraint"))
      ) {
        return failure(
          QuickAttendanceErrorCode.ALREADY_RECORDED,
          "This attendance event has already been recorded today.",
        );
      }

      // Serialization conflict -> retry the transaction.
      if ((error as { code?: string })?.code === "P2034") {
        lastConflict = error;
        continue;
      }

      console.error("[quick-attendance] recordQuickAttendance failed:", error);
      return failure(
        QuickAttendanceErrorCode.INTERNAL_ERROR,
        "Attendance could not be recorded. Please try again.",
      );
    }
  }

  if (lastConflict) {
    console.error("[quick-attendance] transaction serialization conflict:", lastConflict);
    return failure(
      QuickAttendanceErrorCode.CONFLICT,
      "Another request was recorded at the same time. Please try again.",
    );
  }

  return failure(
    QuickAttendanceErrorCode.INTERNAL_ERROR,
    "Attendance could not be recorded. Please try again.",
  );
}