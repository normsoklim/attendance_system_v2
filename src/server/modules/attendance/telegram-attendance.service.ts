// src/server/modules/attendance/telegram-attendance.service.ts
// Check-in / check-out straight from the Telegram reminder bot.
//
// When a staff member taps the inline "Check in" / "Check out" button on their
// attendance reminder, the Telegram webhook calls this service. It records the
// matching attendance event WITHOUT a GPS fix or QR scan (the employee is not
// on the attendance screen). It reuses the existing QUICK method so no database
// migration is required for the button to work.
//
// The which-event logic mirrors the quick-attendance flow: the event is
// constrained to the CURRENT Phnom Penh time window and must match the tapped
// intent (check-in vs check-out). Duplicate events in the same window are
// rejected. The recorded event is a normal AttendanceEvent so duplicate
// detection, reports, working-hour calculations and Telegram alerts all keep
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
import { calculateMobileAttendanceStatus } from "./attendance-status";
import { evaluateAttendanceRecord } from "./attendance-evaluation";
import { derivedAttendanceUpdate } from "./session-status";
import { getEffectiveWorkSchedule } from "./effectiveWorkSchedule";
import {
  ATTENDANCE_ACTION_LABELS,
  DEFAULT_ATTENDANCE_SCHEDULE,
  LUNCH_WINDOW_END_MINUTES,
  type AttendanceScheduleTimes,
} from "./utils/attendanceAction";
import {
  formatPhnomPenhTime,
  getPhnomPenhDateString,
  getPhnomPenhMinutes,
  getPhnomPenhWorkDate,
  timeToMinutes,
} from "./utils/phnomPenhTime";

/** Error codes returned to the Telegram webhook. */
export enum TelegramAttendanceErrorCode {
  EMPLOYEE_NOT_FOUND = "EMPLOYEE_NOT_FOUND",
  ACCOUNT_INACTIVE = "ACCOUNT_INACTIVE",
  NON_WORKING_DAY = "NON_WORKING_DAY",
  NO_ACTION = "NO_ACTION",
  ALREADY_RECORDED = "ALREADY_RECORDED",
  ON_LEAVE = "ON_LEAVE",
  INTERNAL_ERROR = "INTERNAL_ERROR",
}

export type TelegramAttendanceSuccess = {
  success: true;
  message: string;
  data: {
    eventType: AttendanceEventType;
    scannedAt: string;
    status: AttendanceStatus;
  };
};

export type TelegramAttendanceFailure = {
  success: false;
  code: TelegramAttendanceErrorCode;
  message: string;
};

export type TelegramAttendanceResult =
  | TelegramAttendanceSuccess
  | TelegramAttendanceFailure;

/** Roles allowed to record their own attendance via Telegram. */
const EMPLOYEE_ROLES: RoleName[] = [
  RoleName.STAFF,
  RoleName.HR,
  RoleName.INTERNSHIP,
  RoleName.NOT_YET_ROLE,
  RoleName.SUPER_ADMIN,
  RoleName.BOSS,
  RoleName.ADMIN,
];

class TelegramAttendanceError extends Error {
  constructor(
    readonly code: TelegramAttendanceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "TelegramAttendanceError";
  }
}

function failure(
  code: TelegramAttendanceErrorCode,
  message: string,
): TelegramAttendanceFailure {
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
 * Decide which event a Telegram button tap should record.
 *
 * Same window rules as quick attendance: the current window's event must match
 * the tapped intent and must not already be recorded.
 */
function determineTelegramEvent(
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
    currentWindowEvent = null;
  }

  if (!currentWindowEvent) return null;

  const isCheckInEvent =
    currentWindowEvent === AttendanceEventType.MORNING_IN ||
    currentWindowEvent === AttendanceEventType.AFTERNOON_IN;
  if (intent === "check-in" && !isCheckInEvent) return null;
  if (intent === "check-out" && isCheckInEvent) return null;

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
 * Record one attendance action triggered from a chat reminder button.
 *
 * `employeeId` is the linked FaceAttend user id (resolved by the webhook from
 * the Telegram / Teams chat the button was tapped in). No GPS / QR is required.
 */
export async function recordTelegramAttendance(params: {
  employeeId: string;
  intent: "check-in" | "check-out";
  origin?: "telegram" | "teams";
}): Promise<TelegramAttendanceResult> {
  const { employeeId, intent, origin = "telegram" } = params;

  // 1. Identify the employee and verify the account is active.
  const user = await prisma.user.findUnique({
    where: { id: employeeId },
    include: { userRoles: { include: { role: true } } },
  });

  if (!user) {
    return failure(
      TelegramAttendanceErrorCode.EMPLOYEE_NOT_FOUND,
      "Employee not found.",
    );
  }

  const roleName = getEmployeeRoleName(user);
  if (!roleName || !EMPLOYEE_ROLES.includes(roleName)) {
    return failure(
      TelegramAttendanceErrorCode.ACCOUNT_INACTIVE,
      "Only active employee accounts can record attendance.",
    );
  }

  // 2. Load the schedule and confirm today is a working day.
  const schedule = await getSchedule();
  const workDate = getPhnomPenhWorkDate();

  if (!isWorkingDay(schedule.workingDays, workDate)) {
    return failure(
      TelegramAttendanceErrorCode.NON_WORKING_DAY,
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
      TelegramAttendanceErrorCode.ON_LEAVE,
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

          const recorded = getRecordedEventTypes(attendance);
          const scanMinutes = getPhnomPenhMinutes(scannedAt);
          const action = determineTelegramEvent(
            recorded,
            intent,
            scanMinutes,
            schedule,
            workSchedule,
          );

          if (!action) {
            if (
              workSchedule === WorkSchedule.MORNING_SHIFT &&
              scanMinutes >= LUNCH_WINDOW_END_MINUTES
            ) {
              throw new TelegramAttendanceError(
                TelegramAttendanceErrorCode.NO_ACTION,
                "Your morning shift is complete for today.",
              );
            }
            if (
              workSchedule === WorkSchedule.AFTERNOON_SHIFT &&
              scanMinutes < LUNCH_WINDOW_END_MINUTES
            ) {
              throw new TelegramAttendanceError(
                TelegramAttendanceErrorCode.NO_ACTION,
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
              throw new TelegramAttendanceError(
                TelegramAttendanceErrorCode.NO_ACTION,
                "It is not the end of the day yet. To leave early, use the early check-out option and provide a reason.",
              );
            }

            throw new TelegramAttendanceError(
              TelegramAttendanceErrorCode.ALREADY_RECORDED,
              intent === "check-in"
                ? "You have already checked in for this window."
                : "You have already checked out for this window.",
            );
          }

          const event = await tx.attendanceEvent.create({
            data: {
              attendanceId: attendance.id,
              eventType: action,
              scannedAt,
              // Reuse QUICK so the Telegram button works without a DB migration.
              method: AttendanceMethod.QUICK,
            },
          });

          const morningIn =
            action === AttendanceEventType.MORNING_IN
              ? scannedAt
              : attendance.morningIn;
          const lunchOut =
            action === AttendanceEventType.LUNCH_OUT
              ? scannedAt
              : attendance.lunchOut;
          const afternoonIn =
            action === AttendanceEventType.AFTERNOON_IN
              ? scannedAt
              : attendance.afternoonIn;
          const endOut =
            action === AttendanceEventType.END_OF_DAY_OUT
              ? scannedAt
              : attendance.endOut;

          const recordedEventTypes = [
            ...attendance.events.map((existing) => existing.eventType),
            action,
          ];

          const status = calculateMobileAttendanceStatus({
            hasMorningIn: recordedEventTypes.includes(
              AttendanceEventType.MORNING_IN,
            ),
            morningInTime: morningIn,
            hasLunchOut: recordedEventTypes.includes(
              AttendanceEventType.LUNCH_OUT,
            ),
            hasAfternoonIn: recordedEventTypes.includes(
              AttendanceEventType.AFTERNOON_IN,
            ),
            hasEndOfDayOut: recordedEventTypes.includes(
              AttendanceEventType.END_OF_DAY_OUT,
            ),
            lateAfterMinutes: timeToMinutes(schedule.lateAfter),
            absentDetectionMinutes: timeToMinutes(schedule.absentDetectionTime),
            currentTime: scannedAt,
            workSchedule,
          });

          // Persist the four session statuses and the 8-hour calculation so a
          // Telegram/Teams button tap is stored exactly like a QR/GPS scan.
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

          await tx.attendance.update({
            where: { id: attendance.id },
            data: {
              morningIn,
              lunchOut,
              afternoonIn,
              endOut,
              status,
              workSchedule,
              ...derivedAttendanceUpdate(evaluation, {
                morningIn,
                lunchOut,
                afternoonIn,
                endOut,
              }),
            },
          });

          return { event, status };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

      // 4. Send the Telegram office alert after the transaction commits.
      const label = ATTENDANCE_ACTION_LABELS[result.event.eventType];
      sendAttendanceAlert({
        action: mapEventTypeToTelegramAction(result.event.eventType),
        staffName: user.name,
        time: formatPhnomPenhTime(result.event.scannedAt),
        date: getPhnomPenhDateString(result.event.scannedAt),
        status: result.status.toLowerCase(),
        note: `${label} recorded (${origin === "teams" ? "Teams" : "Telegram"} reminder).`,
        source: "quick",
      }).catch((error) => {
        console.error("[telegram-attendance] Telegram notification failed:", error);
      });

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
      if (error instanceof TelegramAttendanceError) {
        return failure(error.code, error.message);
      }

      if (
        error instanceof Error &&
        ((error as { code?: string }).code === "P2002" ||
          error.message.includes("Unique constraint"))
      ) {
        return failure(
          TelegramAttendanceErrorCode.ALREADY_RECORDED,
          "This attendance event has already been recorded.",
        );
      }

      if ((error as { code?: string })?.code === "P2034") {
        lastConflict = error;
        continue;
      }

      console.error("[telegram-attendance] recordTelegramAttendance failed:", error);
      return failure(
        TelegramAttendanceErrorCode.INTERNAL_ERROR,
        "Attendance could not be recorded. Please try again.",
      );
    }
  }

  if (lastConflict) {
    console.error(
      "[telegram-attendance] transaction serialization conflict:",
      lastConflict,
    );
    return failure(
      TelegramAttendanceErrorCode.INTERNAL_ERROR,
      "Another request was recorded at the same time. Please try again.",
    );
  }

  return failure(
    TelegramAttendanceErrorCode.INTERNAL_ERROR,
    "Attendance could not be recorded. Please try again.",
  );
}