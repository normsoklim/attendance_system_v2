// src/server/modules/attendance/mobile-attendance.service.ts
// Mobile GPS attendance engine.
//
// The employee presses ONE button. The backend:
//   1. Verifies the employee account is active.
//   2. Loads the active office geofence.
//   3. Validates the reported GPS accuracy and distance.
//   4. Determines the attendance action from the current Cambodia time.
//   5. Prevents duplicate events (and replays idempotency keys safely).
//   6. Saves the event transactionally and recalculates working hours/status.
//   7. Sends a Telegram notification (never blocks the attendance write).
//
// The frontend NEVER decides which action to record.

import {
  AttendanceEventType,
  AttendanceMethod,
  AttendanceStatus,
  LeaveStatus,
  LocationVerificationStatus,
  Prisma,
  RoleName,
  WorkSchedule,
} from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { sendAttendanceAlert } from "@/server/integrations/notifications";
import { calculateMobileAttendanceStatus } from "./attendance-status";
import { calculateWorkingHoursFromEvents } from "./attendance-calculator";
import { evaluateAttendanceRecord } from "./attendance-evaluation";
import { derivedAttendanceUpdate } from "./session-status";
import {
  ATTENDANCE_ACTION_LABELS,
  type AttendanceScheduleTimes,
  DEFAULT_ATTENDANCE_SCHEDULE,
  getAttendanceAction,
  LUNCH_WINDOW_END_MINUTES,
} from "./utils/attendanceAction";
import {
  computeEventStatuses,
  EVENT_LABELS,
  getCurrentAction,
  getNextUpcomingEvent,
  getRequiredEvents,
  WORK_SCHEDULE_LABELS,
} from "./utils/attendanceSchedule";
import {
  formatPhnomPenhDate,
  formatPhnomPenhTime,
  getPhnomPenhWorkDate,
  timeToMinutes,
} from "./utils/phnomPenhTime";
import { validateOfficeLocation } from "./utils/office-location";
import type { LocationPayload } from "./utils/validateLocation";

/** Error codes returned by the mobile attendance endpoint. */
export enum MobileAttendanceErrorCode {
  UNAUTHORIZED = "UNAUTHORIZED",
  EMPLOYEE_NOT_FOUND = "EMPLOYEE_NOT_FOUND",
  ACCOUNT_INACTIVE = "ACCOUNT_INACTIVE",
  NO_ACTIVE_OFFICE = "NO_ACTIVE_OFFICE",
  LOCATION_PERMISSION_REQUIRED = "LOCATION_PERMISSION_REQUIRED",
  LOCATION_INACCURATE = "LOCATION_INACCURATE",
  OUTSIDE_OFFICE_RADIUS = "OUTSIDE_OFFICE_RADIUS",
  NO_SCHEDULED_ACTION = "NO_SCHEDULED_ACTION",
  ALREADY_RECORDED = "ALREADY_RECORDED",
  NON_WORKING_DAY = "NON_WORKING_DAY",
  ON_LEAVE = "ON_LEAVE",
  INVALID_REQUEST = "INVALID_REQUEST",
  CONFLICT = "CONFLICT",
  INTERNAL_ERROR = "INTERNAL_ERROR",
}

export type MobileAttendanceSuccess = {
  success: true;
  message: string;
  data: {
    eventType: AttendanceEventType;
    scannedAt: string;
    status: AttendanceStatus;
    totalWorkingMinutes: number;
    nextAction: AttendanceEventType | null;
    distanceMeters: number;
    locationStatus: LocationVerificationStatus;
  };
};

export type MobileAttendanceFailure = {
  success: false;
  code: MobileAttendanceErrorCode;
  message: string;
};

export type MobileAttendanceResult = MobileAttendanceSuccess | MobileAttendanceFailure;

export type MobileAttendanceInput = {
  employeeId: string;
  location: LocationPayload;
  idempotencyKey?: string;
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
class MobileAttendanceError extends Error {
  constructor(
    readonly code: MobileAttendanceErrorCode,
    message: string
  ) {
    super(message);
    this.name = "MobileAttendanceError";
  }
}

function failure(
  code: MobileAttendanceErrorCode,
  message: string
): MobileAttendanceFailure {
  return { success: false, code, message };
}

function getEmployeeRoleName(
  user: { userRoles: { role: { name: RoleName } }[] } | null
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

/**
 * Resolve the effective work schedule for an employee on a given day.
 *
 * Priority:
 *   1. An APPROVED WorkScheduleRequest for that day (employee request approved
 *      by an administrator) — this is how an afternoon-only shift is granted.
 *   2. The workSchedule stored on an existing Attendance record for that day.
 *   3. NORMAL (the company default).
 */
export async function getEffectiveWorkSchedule(
  employeeId: string,
  workDate: Date
): Promise<WorkSchedule> {
  const approvedRequest = await prisma.workScheduleRequest.findFirst({
    where: {
      userId: employeeId,
      workDate,
      status: "APPROVED",
    },
    orderBy: { reviewedAt: "desc" },
  });

  if (approvedRequest) {
    return approvedRequest.schedule;
  }

  const attendance = await prisma.attendance.findUnique({
    where: { userId_workDate: { userId: employeeId, workDate } },
    select: { workSchedule: true },
  });

  return attendance?.workSchedule ?? WorkSchedule.NORMAL;
}

function mapEventTypeToTelegramAction(
  eventType: AttendanceEventType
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

function buildSuccessPayload(params: {
  eventType: AttendanceEventType;
  scannedAt: Date;
  status: AttendanceStatus;
  totalWorkingMinutes: number;
  recordedEventTypes: AttendanceEventType[];
  distanceMeters: number;
  locationStatus: LocationVerificationStatus;
  schedule: AttendanceScheduleTimes;
  workSchedule: WorkSchedule;
}): MobileAttendanceSuccess {
  const { eventType, scannedAt, status, totalWorkingMinutes, recordedEventTypes, distanceMeters, locationStatus, schedule, workSchedule } =
    params;

  // The next upcoming required event (for display), schedule-aware so an
  // afternoon-shift employee is never prompted with a morning event.
  const nextAction = getNextUpcomingEvent({
    workSchedule,
    recordedEventTypes,
    schedule,
    now: new Date(),
  });
  const label = ATTENDANCE_ACTION_LABELS[eventType];

  return {
    success: true,
    message: `${label} recorded successfully.`,
    data: {
      eventType,
      scannedAt: scannedAt.toISOString(),
      status,
      totalWorkingMinutes,
      nextAction,
      distanceMeters: Math.round(distanceMeters),
      locationStatus,
    },
  };
}

/**
 * Record one automatic mobile attendance action for an employee.
 *
 * All business rules live here; the route only authenticates and forwards the
 * reported location.
 */
export async function recordMobileAttendance(
  input: MobileAttendanceInput
): Promise<MobileAttendanceResult> {
  const { employeeId, location, idempotencyKey } = input;

  // 1. Identify the employee and verify the account is active.
  const user = await prisma.user.findUnique({
    where: { id: employeeId },
    include: { userRoles: { include: { role: true } } },
  });

  if (!user) {
    return failure(MobileAttendanceErrorCode.EMPLOYEE_NOT_FOUND, "Employee not found.");
  }

  const roleName = getEmployeeRoleName(user);
  if (!roleName || !EMPLOYEE_ROLES.includes(roleName)) {
    return failure(
      MobileAttendanceErrorCode.ACCOUNT_INACTIVE,
      "Only active employee accounts can record attendance."
    );
  }

  // 2. Validate the reported GPS location against the single allowed office.
  const locationResult = validateOfficeLocation(
    location.latitude,
    location.longitude,
    location.accuracy
  );

  if (!locationResult.ok) {
    const failureResult = locationResult as { ok: false; code: string; message: string };
    const code =
      failureResult.code === "LOCATION_INACCURATE"
        ? MobileAttendanceErrorCode.LOCATION_INACCURATE
        : failureResult.code === "OUTSIDE_OFFICE_RADIUS"
          ? MobileAttendanceErrorCode.OUTSIDE_OFFICE_RADIUS
          : MobileAttendanceErrorCode.INVALID_REQUEST;
    return failure(code, failureResult.message);
  }

  // At this locationResult is { ok: true; distanceMeters: number }
  const { distanceMeters } = locationResult;

  // 4. Load the schedule and confirm today is a working day.
  const schedule = await getSchedule();
  const workDate = getPhnomPenhWorkDate();

  if (!isWorkingDay(schedule.workingDays, workDate)) {
    return failure(
      MobileAttendanceErrorCode.NON_WORKING_DAY,
      "Today is not a working day according to the company schedule."
    );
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
    return failure(
      MobileAttendanceErrorCode.ON_LEAVE,
      "You are on approved leave today and cannot check in or check out. Please contact HR if this is incorrect."
    );
  }

  // 4c. Resolve the employee's effective work schedule for today. An approved
  // afternoon-shift request means only afternoon attendance is expected.
  const workSchedule = await getEffectiveWorkSchedule(employeeId, workDate);

  // 5. Determine the attendance action from the current Cambodia time and the
  // employee's work schedule (afternoon shift skips morning/lunch windows).
  const action = getAttendanceAction(new Date(), schedule, workSchedule);
  if (!action) {
    return failure(
      MobileAttendanceErrorCode.NO_SCHEDULED_ACTION,
      "No attendance event is active at this time. Please try again during the correct window."
    );
  }

  const scannedAt = new Date();

  // 6. Idempotency: replay the original result if this request was already saved.
  if (idempotencyKey) {
    const existingEvent = await prisma.attendanceEvent.findUnique({
      where: { idempotencyKey },
      include: { attendance: { include: { events: true } } },
    });

    if (existingEvent) {
      const recordedEventTypes = existingEvent.attendance.events.map((event) => event.eventType);
      return buildSuccessPayload({
        eventType: existingEvent.eventType,
        scannedAt: existingEvent.scannedAt,
        status: existingEvent.attendance.status,
        totalWorkingMinutes: existingEvent.attendance.totalWorkingMinutes,
        recordedEventTypes,
        distanceMeters: existingEvent.distanceMeters ?? distanceMeters,
        locationStatus: existingEvent.locationStatus ?? LocationVerificationStatus.VERIFIED,
        schedule,
        workSchedule,
      });
    }
  }

  // 7. Persist the event transactionally (with a retry on serialization conflicts).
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

          // Reject duplicates inside the transaction (protects against races).
          if (attendance.events.some((event) => event.eventType === action)) {
            throw new MobileAttendanceError(
              MobileAttendanceErrorCode.ALREADY_RECORDED,
              `${ATTENDANCE_ACTION_LABELS[action]} has already been recorded today.`
            );
          }

          // Reject if the idempotency key was consumed by a concurrent request.
          if (idempotencyKey) {
            const duplicate = await tx.attendanceEvent.findUnique({
              where: { idempotencyKey },
            });
            if (duplicate) {
              throw new MobileAttendanceError(
                MobileAttendanceErrorCode.ALREADY_RECORDED,
                "This attendance request has already been recorded."
              );
            }
          }

          // Create the attendance event with location verification data.
          const event = await tx.attendanceEvent.create({
            data: {
              attendanceId: attendance.id,
              eventType: action,
              scannedAt,
              method: AttendanceMethod.GPS,
              latitude: location.latitude,
              longitude: location.longitude,
              accuracyMeters: location.accuracy,
              distanceMeters,
              locationStatus: LocationVerificationStatus.VERIFIED,
              idempotencyKey: idempotencyKey ?? null,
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

          // Recalculate the daily status and working minutes.
          const status = calculateMobileAttendanceStatus({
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

          const working = calculateWorkingHoursFromEvents({
            morningIn,
            lunchOut,
            afternoonIn,
            endOut,
          });

          // Persist the four session statuses and the 8-hour calculation so a
          // GPS scan is stored exactly like a QR/quick scan.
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
              totalWorkingMinutes: working.totalMinutes,
              ...derivedAttendanceUpdate(evaluation, {
                morningIn,
                lunchOut,
                afternoonIn,
                endOut,
              }),
            },
            include: { events: true },
          });

          return {
            event,
            attendance: updatedAttendance,
            status,
            recordedEventTypes,
            workingMinutes: working.totalMinutes,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );

      // 8. Send the Telegram notification after the transaction commits.
      const label = ATTENDANCE_ACTION_LABELS[result.event.eventType];
      sendAttendanceAlert({
        action: mapEventTypeToTelegramAction(result.event.eventType),
        staffName: user.name,
        time: formatPhnomPenhTime(result.event.scannedAt),
        date: formatPhnomPenhDate(result.event.scannedAt),
        status: result.status.toLowerCase(),
        note: `${label} recorded (mobile GPS).`,
        source: "gps",
        location: {
          latitude: location.latitude,
          longitude: location.longitude,
          accuracyM: Math.round(location.accuracy),
          nearestName: "Office (Main)",
          distanceM: Math.round(distanceMeters),
          insideApprovedArea: true,
          source: "gps",
          verifiedAt: scannedAt.toISOString(),
        },
      }).catch((error) => {
        console.error("[mobile-attendance] Telegram notification failed:", error);
      });

      return buildSuccessPayload({
        eventType: result.event.eventType,
        scannedAt: result.event.scannedAt,
        status: result.status,
        totalWorkingMinutes: result.workingMinutes,
        recordedEventTypes: result.recordedEventTypes,
        distanceMeters,
        locationStatus: LocationVerificationStatus.VERIFIED,
        schedule,
        workSchedule,
      });
    } catch (error) {
      if (error instanceof MobileAttendanceError) {
        return failure(error.code, error.message);
      }

      // Prisma unique constraint violation -> duplicate event.
      if (
        error instanceof Error &&
        ((error as { code?: string }).code === "P2002" ||
          error.message.includes("Unique constraint"))
      ) {
        return failure(
          MobileAttendanceErrorCode.ALREADY_RECORDED,
          "This attendance event has already been recorded today."
        );
      }

      // Serialization conflict -> retry the transaction.
      if ((error as { code?: string })?.code === "P2034") {
        lastConflict = error;
        continue;
      }

      console.error("[mobile-attendance] recordMobileAttendance failed:", error);
      return failure(
        MobileAttendanceErrorCode.INTERNAL_ERROR,
        "Attendance could not be recorded. Please try again."
      );
    }
  }

  if (lastConflict) {
    console.error("[mobile-attendance] transaction serialization conflict:", lastConflict);
    return failure(
      MobileAttendanceErrorCode.CONFLICT,
      "Another request was recorded at the same time. Please try again."
    );
  }

  return failure(
    MobileAttendanceErrorCode.INTERNAL_ERROR,
    "Attendance could not be recorded. Please try again."
  );
}

/**
 * Get today's attendance summary for an employee (used by the mobile page).
 *
 * Returns the day's per-event status (Completed / Missed / Not Required /
 * Pending), the current actionable event, the next upcoming event, and the
 * employee's effective work schedule for the day.
 */
export async function getMobileAttendanceStatus(employeeId: string) {
  const workDate = getPhnomPenhWorkDate();

  const attendance = await prisma.attendance.findUnique({
    where: { userId_workDate: { userId: employeeId, workDate } },
    include: { events: { orderBy: { scannedAt: "asc" } } },
  });

  const schedule = await getSchedule();
  const workSchedule = await getEffectiveWorkSchedule(employeeId, workDate);

  const recordedEventTypes = attendance
    ? attendance.events.map((event) => event.eventType)
    : [];

  // Recorded timestamp lookup for the per-event status list.
  const recordedAtByEvent: Partial<Record<AttendanceEventType, Date>> = {};
  if (attendance) {
    for (const event of attendance.events) {
      recordedAtByEvent[event.eventType] = event.scannedAt;
    }
  }

  const now = new Date();

  const eventStatuses = computeEventStatuses({
    workSchedule,
    recordedEventTypes,
    recordedAtByEvent,
    schedule,
    now,
  });

  const currentAction = getCurrentAction({
    workSchedule,
    recordedEventTypes,
    schedule,
    now,
  });

  const nextAction = getNextUpcomingEvent({
    workSchedule,
    recordedEventTypes,
    schedule,
    now,
  });

  const requiredEvents = getRequiredEvents(workSchedule);
  const completedRequiredCount = requiredEvents.filter((eventType) =>
    recordedEventTypes.includes(eventType)
  ).length;

  return {
    workDate,
    workSchedule,
    workScheduleLabel: WORK_SCHEDULE_LABELS[workSchedule],
    requiredEventCount: requiredEvents.length,
    completedRequiredCount,
    currentAction,
    nextAction,
    attendance: attendance
      ? {
          id: attendance.id,
          status: attendance.status,
          note: attendance.note,
          morningIn: attendance.morningIn,
          lunchOut: attendance.lunchOut,
          afternoonIn: attendance.afternoonIn,
          endOut: attendance.endOut,
          totalWorkingMinutes: attendance.totalWorkingMinutes,
          events: attendance.events.map((event) => ({
            id: event.id,
            eventType: event.eventType,
            scannedAt: event.scannedAt,
            method: event.method,
            distanceMeters: event.distanceMeters,
            locationStatus: event.locationStatus,
          })),
        }
      : null,
    // Per-event status list for the "Today's attendance" timeline.
    events: eventStatuses.map((entry) => ({
      eventType: entry.eventType,
      label: EVENT_LABELS[entry.eventType],
      status: entry.status,
      required: entry.required,
      recordedAt: entry.recordedAt,
      windowStart: entry.windowStart,
      windowEnd: entry.windowEnd,
    })),
    schedule,
    serverTime: now.toISOString(),
  };
}