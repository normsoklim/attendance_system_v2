// src/server/modules/attendance/lunch-auto-checkout.service.ts
// Automatic LUNCH check-out for employees who forgot to scan out at noon.
//
// Business rule (confirmed):
//   * Only employees with a VALID MORNING CHECK-IN can receive an automatic
//     lunch check-out. No morning check-in = no lunch check-out at all.
//   * A morning check-in exists but no lunch check-out by 14:00 -> the system
//     records 12:00 (the scheduled lunch check-out time).
//
// Why 14:00 and not 12:00:
//   The lunch window closes at 13:00 (afternoon check-in opens), but the
//   employee may still be at lunch. Waiting until 14:00 gives a full hour of
//   grace after the afternoon session has started, so a late manual lunch scan
//   is never overwritten by the automatic one.
//
// Why the recorded time is 12:00 and not 14:00:
//   The employee did work the morning; the missing scan is an administrative
//   gap, not an absence. Stamping the scheduled 12:00 keeps the morning
//   session's worked minutes correct and prevents a phantom 2-hour lunch from
//   inflating the day. The event is written with method = AUTO so the
//   substitution is auditable.
//
// This job is idempotent: the AttendanceEvent unique constraint on
// (attendanceId, eventType) plus an explicit pre-check make a second run a
// no-op. It never touches the afternoon or evening sessions.

import {
  AttendanceEventType,
  AttendanceMethod,
  AttendanceStatus,
  CheckoutSource,
  RoleName,
} from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { sendAttendanceAlert } from "@/server/integrations/notifications";
import { evaluateAttendanceRecord } from "./attendance-evaluation";
import { derivedAttendanceUpdate } from "./session-status";
import {
  DEFAULT_ATTENDANCE_SCHEDULE,
  LUNCH_WINDOW_END_MINUTES,
  type AttendanceScheduleTimes,
} from "./utils/attendanceAction";
import { EVENT_LABELS } from "./utils/attendanceSchedule";
import {
  formatPhnomPenhDate,
  formatPhnomPenhTime,
  getPhnomPenhDateString,
  getPhnomPenhMinutes,
  getPhnomPenhWorkDate,
  timeToMinutes,
} from "./utils/phnomPenhTime";
import { isKhmerNonWorkingHoliday } from "./utils/attendanceData";

/** Roles whose attendance is auto-completed. Mirrors the evening job. */
const AUTO_CHECKOUT_ROLES: RoleName[] = [
  RoleName.STAFF,
  RoleName.HR,
  RoleName.INTERNSHIP,
  RoleName.NOT_YET_ROLE,
];

/**
 * Statuses that mean the employee did not work today. ABSENT is deliberately
 * excluded: it is only the provisional morning outcome, and an employee with a
 * valid morning check-in is never ABSENT for the morning session.
 */
const NON_WORKING_STATUSES = new Set<AttendanceStatus>([
  AttendanceStatus.ON_LEAVE,
  AttendanceStatus.HOLIDAY,
  AttendanceStatus.DAY_OFF,
  AttendanceStatus.JOINED_EVENT,
]);

/** Phnom Penh time ("HH:mm") from which a forgotten lunch scan becomes AUTO. */
function getLunchAutoCheckoutAtTime(): string {
  return process.env.LUNCH_AUTO_CHECKOUT_AT_TIME || "14:00";
}

/** Note stored on the record so the automatic lunch check-out is auditable. */
const LUNCH_AUTO_CHECKOUT_NOTE =
  "Auto lunch check-out - forgot to check out (recorded 12:00).";

export type LunchAutoCheckoutSummary = {
  message: string;
  date: string;
  weekday: string;
  /** Scheduled lunch time (HH:mm) stamped on the automatic check-out. */
  lunchTime: string;
  /** Phnom Penh time (HH:mm) from which a forgotten lunch scan becomes AUTO. */
  autoCheckoutAtTime: string;
  /** Number of records that received an automatic lunch check-out. */
  checkedOut: number;
  /** Number of employee records inspected. */
  processed: number;
  details: Array<{
    userId: string;
    name: string;
    status: "auto_checked_out" | "skipped";
    reason?: string;
  }>;
};

/** Load the active company schedule, falling back to sensible defaults. */
async function getSchedule(): Promise<
  AttendanceScheduleTimes & { workingDays: string }
> {
  const schedule = await prisma.companySchedule.findFirst({
    where: { isActive: true },
  });

  if (!schedule) {
    return {
      ...DEFAULT_ATTENDANCE_SCHEDULE,
      workingDays: "1,2,3,4,5",
    };
  }

  return {
    earlyCheckInStartTime: (
      schedule as unknown as { earlyCheckInStartTime: string }
    ).earlyCheckInStartTime,
    morningCheckInTime: schedule.morningCheckInTime,
    lunchCheckOutTime: schedule.lunchCheckOutTime,
    afternoonCheckInTime: schedule.afternoonCheckInTime,
    endOfDayCheckOutTime: schedule.endOfDayCheckOutTime,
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
 * Build the automatic lunch check-out timestamp: the scheduled lunch time
 * (e.g. 12:00) on the given Phnom Penh work date.
 */
function buildLunchCheckoutTimestamp(
  workDate: Date,
  lunchCheckOutTime: string,
): Date {
  const dateKey = getPhnomPenhDateString(workDate);
  return new Date(`${dateKey}T${lunchCheckOutTime}:00+07:00`);
}

/**
 * Auto check-out the lunch session for every eligible employee.
 *
 * Eligibility (all must hold):
 *   1. today is a working day (company schedule + not a Khmer holiday),
 *   2. the employee is not on approved leave,
 *   3. the attendance record is not a non-working status,
 *   4. a VALID MORNING CHECK-IN exists (the core rule),
 *   5. no LUNCH_OUT has been recorded yet,
 *   6. it is at/after the lunch auto-checkout time (14:00).
 *
 * Safe to call repeatedly: an employee who already has a LUNCH_OUT event is
 * skipped, and the unique constraint is the final guard.
 */
export async function runLunchAutoCheckout(): Promise<LunchAutoCheckoutSummary> {
  const now = new Date();
  const currentDate = getPhnomPenhDateString(now);
  const workDate = getPhnomPenhWorkDate(now);
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    weekday: "long",
  }).format(now);

  const schedule = await getSchedule();
  const lunchTime = schedule.lunchCheckOutTime;
  const autoCheckoutAtTime = getLunchAutoCheckoutAtTime();

  const details: LunchAutoCheckoutSummary["details"] = [];
  let checkedOut = 0;
  let processed = 0;

  const skip = (message: string): LunchAutoCheckoutSummary => ({
    message,
    date: currentDate,
    weekday,
    lunchTime,
    autoCheckoutAtTime,
    checkedOut: 0,
    processed: 0,
    details,
  });

  // 1. Working day only.
  if (!isWorkingDay(schedule.workingDays, workDate)) {
    return skip(`${weekday} is not a working day. Skipping lunch auto check-out.`);
  }

  // 2. Khmer public holidays / lunar events are non-working days.
  const holiday = isKhmerNonWorkingHoliday(currentDate);
  if (holiday) {
    return skip(
      `${holiday.nameEn || holiday.nameKm} is a holiday. Skipping lunch auto check-out.`,
    );
  }

  // 3. Never run before the grace period has elapsed.
  if (getPhnomPenhMinutes(now) < timeToMinutes(autoCheckoutAtTime)) {
    return skip(
      `Before ${autoCheckoutAtTime}. Lunch check-out still pending. Skipping lunch auto check-out.`,
    );
  }

  // 4. Load active employees with today's attendance, leave and events.
  const users = await prisma.user.findMany({
    where: {
      status: "active",
      userRoles: { some: { role: { name: { in: AUTO_CHECKOUT_ROLES } } } },
    },
    include: {
      attendances: {
        where: { workDate },
        include: { events: true },
      },
      leaveRequests: {
        where: {
          status: "APPROVED",
          startDate: { lte: new Date(`${currentDate}T23:59:59+07:00`) },
          endDate: { gte: workDate },
        },
      },
    },
  });

  const scannedAt = buildLunchCheckoutTimestamp(workDate, lunchTime);
  const prettyTime = formatPhnomPenhTime(scannedAt);
  const prettyDate = formatPhnomPenhDate(scannedAt);

  for (const user of users) {
    processed++;

    // 5. Approved leave today -> not a working day for this employee.
    if (user.leaveRequests.length > 0) {
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: "approved_leave",
      });
      continue;
    }

    const attendance = user.attendances[0];

    // 6. No attendance record -> nothing to complete.
    if (!attendance) {
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: "no_attendance_record",
      });
      continue;
    }

    // 7. Non-working statuses are never auto-completed.
    if (NON_WORKING_STATUSES.has(attendance.status)) {
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: `status_${attendance.status.toLowerCase()}`,
      });
      continue;
    }

    // 8. THE CORE RULE: no valid morning check-in -> no lunch check-out.
    const morningIn =
      attendance.morningIn ??
      attendance.events.find(
        (event) => event.eventType === AttendanceEventType.MORNING_IN,
      )?.scannedAt ??
      null;

    if (!morningIn) {
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: "no_morning_checkin",
      });
      continue;
    }

    // 9. Already checked out for lunch -> idempotent no-op.
    const hasLunchOut =
      Boolean(attendance.lunchOut) ||
      attendance.events.some(
        (event) => event.eventType === AttendanceEventType.LUNCH_OUT,
      );

    if (hasLunchOut) {
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: "already_checked_out",
      });
      continue;
    }

    // 10. Persist transactionally. A concurrent manual lunch scan wins.
    try {
      const result = await prisma.$transaction(async (tx) => {
        const current = await tx.attendance.findUnique({
          where: { id: attendance.id },
          include: { events: true },
        });

        if (!current) {
          throw new Error("Attendance record not found");
        }

        const currentMorningIn =
          current.morningIn ??
          current.events.find(
            (event) => event.eventType === AttendanceEventType.MORNING_IN,
          )?.scannedAt ??
          null;

        // Re-check the core rule inside the transaction.
        if (!currentMorningIn) {
          return { alreadyRecorded: true as const };
        }

        const currentHasLunchOut =
          Boolean(current.lunchOut) ||
          current.events.some(
            (event) => event.eventType === AttendanceEventType.LUNCH_OUT,
          );

        if (currentHasLunchOut) {
          return { alreadyRecorded: true as const };
        }

        await tx.attendanceEvent.create({
          data: {
            attendanceId: current.id,
            eventType: AttendanceEventType.LUNCH_OUT,
            scannedAt,
            method: AttendanceMethod.AUTO,
          },
        });

        const lunchOut = scannedAt;

        // Re-evaluate the sessions with the new lunch timestamp so the
        // persisted statuses and the 8-hour calculation stay consistent.
        const evaluation = evaluateAttendanceRecord(
          {
            morningIn: currentMorningIn,
            lunchOut,
            afternoonIn: current.afternoonIn,
            endOut: current.endOut,
          },
          now,
          {
            lunchCloseMinutes: LUNCH_WINDOW_END_MINUTES,
            afternoonCloseMinutes: timeToMinutes(schedule.endOfDayCheckOutTime),
            workSchedule: current.workSchedule,
            workDate,
          },
        );

        const updated = await tx.attendance.update({
          where: { id: current.id },
          data: {
            lunchOut,
            note: current.note
              ? `${current.note} · ${LUNCH_AUTO_CHECKOUT_NOTE}`
              : LUNCH_AUTO_CHECKOUT_NOTE,
            ...derivedAttendanceUpdate(
              evaluation,
              {
                morningIn: currentMorningIn,
                lunchOut,
                afternoonIn: current.afternoonIn,
                endOut: current.endOut,
              },
              // The lunch scan is automatic, but the END-OF-DAY source is
              // still whatever it was; only the evening job sets AUTO there.
              CheckoutSource.MANUAL,
            ),
          },
        });

        return {
          alreadyRecorded: false as const,
          status: updated.status,
        };
      });

      if (result.alreadyRecorded) {
        details.push({
          userId: user.id,
          name: user.name,
          status: "skipped",
          reason: "already_checked_out",
        });
        continue;
      }

      checkedOut++;
      details.push({
        userId: user.id,
        name: user.name,
        status: "auto_checked_out",
      });

      // 11. Notify (fire-and-forget; never break the run).
      sendAttendanceAlert({
        action: "lunchOut",
        staffName: user.name,
        time: prettyTime,
        date: prettyDate,
        status: result.status.toLowerCase(),
        note: `${EVENT_LABELS[AttendanceEventType.LUNCH_OUT]} recorded automatically (forgot to check out).`,
        source: "auto",
      }).catch((error) => {
        console.error(
          "[lunch-auto-checkout] Telegram notification failed:",
          error,
        );
      });
    } catch (error) {
      // A concurrent manual lunch scan wins; treat as already done.
      if (
        error instanceof Error &&
        ((error as { code?: string }).code === "P2002" ||
          error.message.includes("Unique constraint"))
      ) {
        details.push({
          userId: user.id,
          name: user.name,
          status: "skipped",
          reason: "already_checked_out",
        });
        continue;
      }

      console.error(
        `[lunch-auto-checkout] failed for user ${user.id}:`,
        error instanceof Error ? error.message : error,
      );
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: "error",
      });
    }
  }

  return {
    message: "Lunch auto check-out completed.",
    date: currentDate,
    weekday,
    lunchTime,
    autoCheckoutAtTime,
    checkedOut,
    processed,
    details,
  };
}
