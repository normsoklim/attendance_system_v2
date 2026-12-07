// src/server/modules/attendance/auto-checkout.service.ts
// Automatic end-of-day check-out for employees who forgot to check out.
//
// Business rules
// --------------
//   * Runs after the company's end-of-day check-out time (e.g. 17:00) plus an
//     optional grace period (AUTO_CHECKOUT_GRACE_MINUTES, default 0).
//   * Only active employees (STAFF / HR / NOT_YET_ROLE / INTERNSHIP) are
//     considered, mirroring the absent-detection and reminder jobs.
//   * An employee is auto-checked-out when ALL of the following hold:
//       - today is a working day (company schedule + not a Khmer holiday),
//       - they are not on approved leave for the day,
//       - their attendance status is not ABSENT / ON_LEAVE / HOLIDAY / DAY_OFF /
//         JOINED_EVENT (those days are not worked days),
//       - they have already checked in (morningIn present, or a MORNING_IN /
//         AFTERNOON_IN event), i.e. they actually worked today,
//       - they have NOT already recorded END_OF_DAY_OUT (or endOut).
//   * The auto check-out is written as a NORMAL AttendanceEvent with
//     method = AUTO and scannedAt = the scheduled end-of-day time, so reports,
//     working-hour calculations, duplicate detection and the UI all keep working
//     exactly as with a manual check-out.
//   * The daily status is recalculated with calculateMobileAttendanceStatus so a
//     complete day becomes PRESENT (or LATE if the morning check-in was late).
//   * A Telegram alert is sent (source = "auto") and the run is idempotent: a
//     second invocation on the same day is a no-op.
//
// The service is intentionally DB-driven and side-effect-safe: any per-employee
// failure is logged and skipped so one bad row can never abort the whole run.

import {
  AttendanceEventType,
  AttendanceMethod,
  AttendanceStatus,
  Prisma,
  RoleName,
} from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { sendAttendanceAlert } from "@/server/integrations/notifications";
import { calculateMobileAttendanceStatus } from "./attendance-status";
import { calculateWorkingHoursFromEvents } from "./attendance-calculator";
import {
  ATTENDANCE_ACTION_LABELS,
  DEFAULT_ATTENDANCE_SCHEDULE,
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

/** Roles whose attendance is auto-completed at the end of the day. */
const AUTO_CHECKOUT_ROLES: RoleName[] = [
  RoleName.STAFF,
  RoleName.HR,
  RoleName.INTERNSHIP,
  RoleName.NOT_YET_ROLE,
];

/** Attendance statuses that mean the employee did not work today. */
const NON_WORKING_STATUSES = new Set<AttendanceStatus>([
  AttendanceStatus.ABSENT,
  AttendanceStatus.ON_LEAVE,
  AttendanceStatus.HOLIDAY,
  AttendanceStatus.DAY_OFF,
  AttendanceStatus.JOINED_EVENT,
]);

/** Note stored on the attendance record so the auto check-out is auditable. */
const AUTO_CHECKOUT_NOTE = "Auto check-out - forgot to check out.";

export type AutoCheckoutSummary = {
  message: string;
  date: string;
  weekday: string;
  /** Scheduled end-of-day time (HH:mm) used for the auto check-out. */
  endOfDayTime: string;
  /** Number of attendance records that were auto-checked-out. */
  checkedOut: number;
  /** Number of employee records inspected. */
  processed: number;
  /** Per-employee outcome, useful for cron logs / debugging. */
  details: Array<{
    userId: string;
    name: string;
    status: "auto_checked_out" | "skipped";
    reason?: string;
  }>;
};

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

/** Whether the employee actually worked today (has any check-in). */
function hasCheckedIn(recorded: Set<AttendanceEventType>): boolean {
  return (
    recorded.has(AttendanceEventType.MORNING_IN) ||
    recorded.has(AttendanceEventType.AFTERNOON_IN)
  );
}

/**
 * Build the auto check-out timestamp for a work date.
 *
 * Uses the scheduled end-of-day time (e.g. 17:00) on the given Phnom Penh work
 * date, so the recorded check-out matches the company schedule rather than the
 * (possibly much later) cron run time.
 */
function buildAutoCheckoutTimestamp(
  workDate: Date,
  endOfDayCheckOutTime: string,
): Date {
  const dateKey = getPhnomPenhDateString(workDate);
  return new Date(`${dateKey}T${endOfDayCheckOutTime}:00+07:00`);
}

/**
 * Auto check-out every eligible employee for the current Phnom Penh work date.
 *
 * This is the single entry point used by the cron route. It is safe to call
 * repeatedly: an employee who already has an END_OF_DAY_OUT event (or endOut
 * timestamp) is skipped.
 */
export async function runAutoCheckout(): Promise<AutoCheckoutSummary> {
  const now = new Date();
  const currentDate = getPhnomPenhDateString(now);
  const workDate = getPhnomPenhWorkDate(now);
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    weekday: "long",
  }).format(now);

  const schedule = await getSchedule();
  const endOfDayTime = schedule.endOfDayCheckOutTime;

  const details: AutoCheckoutSummary["details"] = [];
  let checkedOut = 0;
  let processed = 0;

  // 1. Only run on configured working days.
  if (!isWorkingDay(schedule.workingDays, workDate)) {
    return {
      message: `${weekday} is not a working day. Skipping auto check-out.`,
      date: currentDate,
      weekday,
      endOfDayTime,
      checkedOut: 0,
      processed: 0,
      details,
    };
  }

  // 2. Skip Khmer public holidays / lunar events (treated as non-working days).
  const holiday = isKhmerNonWorkingHoliday(currentDate);
  if (holiday) {
    return {
      message: `${holiday.nameEn || holiday.nameKm} is a holiday. Skipping auto check-out.`,
      date: currentDate,
      weekday,
      endOfDayTime,
      checkedOut: 0,
      processed: 0,
      details,
    };
  }

  // 3. Only auto check out once the end-of-day time (+ grace) has passed.
  const graceMinutes = Number(process.env.AUTO_CHECKOUT_GRACE_MINUTES) || 0;
  const endOfDayMinutes = timeToMinutes(endOfDayTime) + graceMinutes;
  if (getPhnomPenhMinutes(now) < endOfDayMinutes) {
    return {
      message: `Before ${endOfDayTime} (+${graceMinutes}m grace). Skipping auto check-out.`,
      date: currentDate,
      weekday,
      endOfDayTime,
      checkedOut: 0,
      processed: 0,
      details,
    };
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

  const scannedAt = buildAutoCheckoutTimestamp(workDate, endOfDayTime);
  const prettyTime = formatPhnomPenhTime(scannedAt);
  const prettyDate = formatPhnomPenhDate(scannedAt);

  for (const user of users) {
    processed++;

    // 5. Skip employees on approved leave today.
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

    // 6. No attendance record at all -> nothing to check out (absent detection
    //    already handles the no-show case).
    if (!attendance) {
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: "no_attendance_record",
      });
      continue;
    }

    // 7. Skip non-working statuses (absent / leave / holiday / day off / event).
    if (NON_WORKING_STATUSES.has(attendance.status)) {
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: `status_${attendance.status.toLowerCase()}`,
      });
      continue;
    }

    const recorded = getRecordedEventTypes(attendance);

    // 8. Already checked out -> idempotent no-op.
    if (recorded.has(AttendanceEventType.END_OF_DAY_OUT)) {
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: "already_checked_out",
      });
      continue;
    }

    // 9. Must have actually checked in today.
    if (!hasCheckedIn(recorded)) {
      details.push({
        userId: user.id,
        name: user.name,
        status: "skipped",
        reason: "not_checked_in",
      });
      continue;
    }

    // 10. Persist the auto check-out transactionally. A concurrent manual
    //     check-out (unique constraint) is treated as already done.
    try {
      const result = await prisma.$transaction(async (tx) => {
        const current = await tx.attendance.findUnique({
          where: { id: attendance.id },
          include: { events: true },
        });

        if (!current) {
          throw new Error("Attendance record not found");
        }

        const currentRecorded = getRecordedEventTypes(current);
        if (currentRecorded.has(AttendanceEventType.END_OF_DAY_OUT)) {
          return { alreadyRecorded: true as const };
        }

        const event = await tx.attendanceEvent.create({
          data: {
            attendanceId: current.id,
            eventType: AttendanceEventType.END_OF_DAY_OUT,
            scannedAt,
            method: AttendanceMethod.AUTO,
          },
        });

        const morningIn = current.morningIn;
        const lunchOut = current.lunchOut;
        const afternoonIn = current.afternoonIn;
        const endOut = scannedAt;

        const recordedEventTypes = [
          ...current.events.map((existing) => existing.eventType),
          AttendanceEventType.END_OF_DAY_OUT,
        ];

        const status = calculateMobileAttendanceStatus({
          hasMorningIn: recordedEventTypes.includes(AttendanceEventType.MORNING_IN),
          morningInTime: morningIn,
          hasLunchOut: recordedEventTypes.includes(AttendanceEventType.LUNCH_OUT),
          hasAfternoonIn: recordedEventTypes.includes(AttendanceEventType.AFTERNOON_IN),
          hasEndOfDayOut: true,
          lateAfterMinutes: timeToMinutes(schedule.lateAfter),
          absentDetectionMinutes: timeToMinutes(schedule.absentDetectionTime),
          currentTime: scannedAt,
          workSchedule: current.workSchedule,
        });

        const working = calculateWorkingHoursFromEvents({
          morningIn,
          lunchOut,
          afternoonIn,
          endOut,
        });

        const updated = await tx.attendance.update({
          where: { id: current.id },
          data: {
            endOut,
            status,
            totalWorkingMinutes: working.totalMinutes,
            note: current.note
              ? `${current.note} · ${AUTO_CHECKOUT_NOTE}`
              : AUTO_CHECKOUT_NOTE,
          },
        });

        return {
          alreadyRecorded: false as const,
          event,
          status: updated.status,
          workingMinutes: working.totalMinutes,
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

      // 11. Notify via Telegram (fire-and-forget; never break the run).
      sendAttendanceAlert({
        action: "endOut",
        staffName: user.name,
        time: prettyTime,
        date: prettyDate,
        status: result.status.toLowerCase(),
        note: `${EVENT_LABELS[AttendanceEventType.END_OF_DAY_OUT]} recorded automatically (${ATTENDANCE_ACTION_LABELS[AttendanceEventType.END_OF_DAY_OUT]}).`,
        source: "auto",
      }).catch((error) => {
        console.error("[auto-checkout] Telegram notification failed:", error);
      });
    } catch (error) {
      // A concurrent manual check-out wins; treat as already done.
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
        `[auto-checkout] failed for user ${user.id}:`,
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
    message: "Auto check-out completed.",
    date: currentDate,
    weekday,
    endOfDayTime,
    checkedOut,
    processed,
    details,
  };
}