// src/server/modules/attendance/early-checkout.service.ts
// Early check-out (leaving before a scheduled time).
//
// The normal four-scan flow records LUNCH_OUT only from the configured lunch
// time (e.g. 12:00) and END_OF_DAY_OUT only from the configured end-of-day time
// (e.g. 17:00). This service lets an employee record an EARLY check-out before
// those times, as long as they have not yet recorded the corresponding event.
// A reason is REQUIRED and stored on the attendance record (`Attendance.note`)
// so managers can review why the employee left early.
//
// A missing attendance row never blocks the check-out: the record is created on
// demand, so an employee whose day was started on another device (or whose
// dashboard snapshot is stale) can still check out with a reason.
//
// Two sessions are supported:
//   - "end-of-day" (default): records an early END_OF_DAY_OUT before end of day.
//   - "lunch": records an early LUNCH_OUT before the lunch check-out time.
//
// The recorded event is a normal AttendanceEvent, so the existing duplicate
// detection, reports and the face-recognition flow all keep working.

import {
  AttendanceEventType,
  AttendanceMethod,
  AttendanceStatus,
} from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { sendAttendanceAlert } from "@/server/integrations/notifications";
import { calculateWorkingHoursFromEvents } from "./attendance-calculator";
import { evaluateAttendanceRecord } from "./attendance-evaluation";
import { derivedAttendanceUpdate } from "./session-status";
import { LUNCH_WINDOW_END_MINUTES } from "./utils/attendanceAction";
import {
  formatPhnomPenhTime,
  getPhnomPenhDateString,
  getPhnomPenhMinutes,
  getPhnomPenhWorkDate,
  timeToMinutes,
} from "./utils/phnomPenhTime";
import {
  buildVerifiedAttendanceLocation,
  validateOfficeLocation,
} from "./utils/office-location";
import { getEffectiveWorkSchedule } from "./effectiveWorkSchedule";

/** Maximum length of an early check-out reason. */
export const MAX_EARLY_CHECKOUT_REASON_LENGTH = 500;

/**
 * Which scheduled boundary the early check-out is taken before.
 *   - "end-of-day": leaving before the end-of-day check-out time.
 *   - "lunch": leaving before the lunch check-out time.
 */
export type EarlyCheckoutSession = "end-of-day" | "lunch";

/** Error codes returned by the early check-out endpoint. */
export enum EarlyCheckoutErrorCode {
  UNAUTHORIZED = "UNAUTHORIZED",
  EMPLOYEE_NOT_FOUND = "EMPLOYEE_NOT_FOUND",
  REASON_REQUIRED = "REASON_REQUIRED",
  NON_WORKING_DAY = "NON_WORKING_DAY",
  NOT_CHECKED_IN = "NOT_CHECKED_IN",
  ALREADY_CHECKED_OUT = "ALREADY_CHECKED_OUT",
  NOT_EARLY = "NOT_EARLY",
  CONFLICT = "CONFLICT",
  INTERNAL_ERROR = "INTERNAL_ERROR",
  LOCATION_REJECTED = "LOCATION_REJECTED",
}

export type EarlyCheckoutSuccess = {
  success: true;
  message: string;
  data: {
    eventType: AttendanceEventType;
    scannedAt: string;
    status: AttendanceStatus;
    totalWorkingMinutes: number;
  };
};

export type EarlyCheckoutFailure = {
  success: false;
  code: EarlyCheckoutErrorCode;
  message: string;
};

export type EarlyCheckoutResult = EarlyCheckoutSuccess | EarlyCheckoutFailure;

export type EarlyCheckoutInput = {
  employeeId: string;
  reason: string;
  /**
   * Which early check-out is being recorded. Defaults to "end-of-day" (the
   * self-service dashboard button); pass "lunch" to leave before lunch time.
   */
  session?: EarlyCheckoutSession;
  /**
   * How the early check-out was captured. Defaults to QUICK (the self-service
   * dashboard button); the face-scan flow passes FACE so the recorded event
   * reflects that a face recognition check-out was performed.
   */
  method?: AttendanceMethod;
  location?: { latitude: number; longitude: number; accuracy?: number };
};

/** Internal error that aborts the DB transaction with a clean API response. */
class EarlyCheckoutError extends Error {
  constructor(
    readonly code: EarlyCheckoutErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "EarlyCheckoutError";
  }
}

function failure(
  code: EarlyCheckoutErrorCode,
  message: string,
): EarlyCheckoutFailure {
  return { success: false, code, message };
}

/** Load the active company schedule, falling back to sensible defaults. */
async function getSchedule(): Promise<{
  endOfDayCheckOutTime: string;
  lunchCheckOutTime: string;
  afternoonCheckInTime: string;
  absentDetectionTime: string;
  lateAfter: string;
  workingDays: string;
}> {
  const schedule = await prisma.companySchedule.findFirst({
    where: { isActive: true },
  });

  if (!schedule) {
    return {
      endOfDayCheckOutTime: "17:00",
      lunchCheckOutTime: "12:00",
      afternoonCheckInTime: "13:30",
      absentDetectionTime: "09:00",
      lateAfter: "08:15",
      workingDays: "1,2,3,4,5",
    };
  }

  return {
    endOfDayCheckOutTime: schedule.endOfDayCheckOutTime,
    lunchCheckOutTime: schedule.lunchCheckOutTime,
    afternoonCheckInTime: schedule.afternoonCheckInTime,
    absentDetectionTime: schedule.absentDetectionTime,
    lateAfter: schedule.lateAfter,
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
 * Record an early check-out for the employee.
 *
 * Eligibility (end-of-day session):
 *   - they have NOT already checked out (no endOut / END_OF_DAY_OUT event),
 *   - the current Phnom Penh time is BEFORE the end-of-day check-out time.
 *
 * Eligibility (lunch session):
 *   - they have NOT already recorded a lunch check-out (no lunchOut / LUNCH_OUT),
 *   - the current Phnom Penh time is BEFORE the lunch check-out time.
 *
 * A non-empty reason is mandatory and stored on the attendance record. The
 * attendance row is created on demand when it does not exist yet, so a prior
 * check-in is not required to check out.
 */
export async function recordEarlyCheckout(
  input: EarlyCheckoutInput,
): Promise<EarlyCheckoutResult> {
  // Self-service early check-outs come from the dashboard quick button, so the
  // default method is QUICK; the face-scan flow explicitly passes FACE.
  const {
    employeeId,
    method = AttendanceMethod.QUICK,
    location,
    session = "end-of-day",
  } = input;
  const reason = input.reason?.trim() ?? "";

  // 1. A reason is mandatory for an early check-out.
  if (!reason) {
    return failure(
      EarlyCheckoutErrorCode.REASON_REQUIRED,
      "Please tell us why you are checking out early.",
    );
  }
  if (reason.length > MAX_EARLY_CHECKOUT_REASON_LENGTH) {
    return failure(
      EarlyCheckoutErrorCode.REASON_REQUIRED,
      `The reason must be ${MAX_EARLY_CHECKOUT_REASON_LENGTH} characters or fewer.`,
    );
  }

  // 2. Identify the employee.
  const user = await prisma.user.findUnique({
    where: { id: employeeId },
    select: { id: true, name: true },
  });

  if (!user) {
    return failure(EarlyCheckoutErrorCode.EMPLOYEE_NOT_FOUND, "Employee not found.");
  }

  // 3. Validate the reported GPS location against the single allowed office.
  //    An early check-out MUST carry a location — attendance can only be
  //    recorded inside the company geofence. A missing/invalid location is
  //    rejected so the check cannot be bypassed by omitting the field (or when
  //    the device fails to report GPS).
  if (
    !location ||
    !Number.isFinite(location.latitude) ||
    !Number.isFinite(location.longitude)
  ) {
    return failure(
      EarlyCheckoutErrorCode.LOCATION_REJECTED,
      "A valid location is required to record attendance. Please enable GPS and try again inside the office.",
    );
  }

  const locationResult = validateOfficeLocation(
    location.latitude,
    location.longitude,
    location.accuracy
  );
  if (!locationResult.ok) {
    const failureResult = locationResult as { ok: false; code: string; message: string };
    return failure(
      EarlyCheckoutErrorCode.LOCATION_REJECTED,
      failureResult.message,
    );
  }

  // 4. Load the schedule and confirm today is a working day.
  const schedule = await getSchedule();
  const workDate = getPhnomPenhWorkDate();

  if (!isWorkingDay(schedule.workingDays, workDate)) {
    return failure(
      EarlyCheckoutErrorCode.NON_WORKING_DAY,
      "Today is not a working day according to the company schedule.",
    );
  }

  // 5. It only makes sense to check out EARLY — before the relevant boundary.
  const now = new Date();
  const nowMinutes = getPhnomPenhMinutes(now);

  if (session === "lunch") {
    const lunchStart = timeToMinutes(schedule.lunchCheckOutTime);
    if (nowMinutes >= lunchStart) {
      return failure(
        EarlyCheckoutErrorCode.NOT_EARLY,
        "It is already lunch time. Please use the normal lunch check-out instead.",
      );
    }
  } else {
    const endOfDayStart = timeToMinutes(schedule.endOfDayCheckOutTime);
    if (nowMinutes >= endOfDayStart) {
      return failure(
        EarlyCheckoutErrorCode.NOT_EARLY,
        "It is already past the end-of-day check-out time. Please use the normal check-out instead.",
      );
    }
  }

  // 6. Persist the early check-out transactionally.
  const workSchedule = await getEffectiveWorkSchedule(employeeId, workDate);
  const scannedAt = now;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const attendance = await tx.attendance.findUnique({
        where: { userId_workDate: { userId: employeeId, workDate } },
        include: { events: true },
      });

      if (session === "lunch") {
        // An early check-out must never be blocked by a missing attendance row.
        // The dashboard snapshot can be absent (no record yet, a failed lookup,
        // or a day started on another device), so create the record on demand
        // instead of rejecting the employee. The reason is still mandatory and
        // is stored on the record for manager review.
        const record =
          attendance ??
          (await tx.attendance.create({
            data: {
              userId: employeeId,
              workDate,
              status: AttendanceStatus.INCOMPLETE,
              workSchedule,
            },
            include: { events: true },
          }));

        const alreadyRecorded =
          !!record.lunchOut ||
          record.events.some(
            (event) => event.eventType === AttendanceEventType.LUNCH_OUT,
          );

        if (alreadyRecorded) {
          throw new EarlyCheckoutError(
            EarlyCheckoutErrorCode.ALREADY_CHECKED_OUT,
            "You have already checked out for lunch today.",
          );
        }

        // Record a normal LUNCH_OUT event so duplicate detection, reports and the
        // face-recognition flow all keep working.
        const event = await tx.attendanceEvent.create({
          data: {
            attendanceId: record.id,
            eventType: AttendanceEventType.LUNCH_OUT,
            scannedAt,
            method,
          },
        });

        const working = calculateWorkingHoursFromEvents({
          morningIn: record.morningIn,
          lunchOut: scannedAt,
          afternoonIn: null,
          endOut: null,
        });

        // Keep the derived session statuses and 8-hour columns in sync with the
        // timestamps this early check-out just wrote.
        const nextScans = {
          morningIn: record.morningIn,
          lunchOut: scannedAt,
          afternoonIn: record.afternoonIn,
          endOut: record.endOut,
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

        const updated = await tx.attendance.update({
          where: { id: record.id },
          data: {
            lunchOut: scannedAt,
            note: reason,
            workSchedule,
            totalWorkingMinutes: working.totalMinutes,
            ...derivedAttendanceUpdate(evaluation, nextScans),
          },
        });

        return {
          event,
          status: updated.status,
          workingMinutes: working.totalMinutes,
        };
      }

      // end-of-day session
      // Same rule as the lunch session: never block the employee because the
      // attendance row is missing. Create it on demand and record the check-out.
      const record =
        attendance ??
        (await tx.attendance.create({
          data: {
            userId: employeeId,
            workDate,
            status: AttendanceStatus.INCOMPLETE,
            workSchedule,
          },
          include: { events: true },
        }));

      const alreadyRecorded =
        !!record.endOut ||
        record.events.some(
          (event) => event.eventType === AttendanceEventType.END_OF_DAY_OUT,
        );

      if (alreadyRecorded) {
        throw new EarlyCheckoutError(
          EarlyCheckoutErrorCode.ALREADY_CHECKED_OUT,
          "You have already checked out today.",
        );
      }

      // Record a normal END_OF_DAY_OUT event so duplicate detection, reports and
      // the face-recognition flow all keep working. No QR token is involved in a
      // self-service early check-out, so the method stays at its default (QUICK).
      const event = await tx.attendanceEvent.create({
        data: {
          attendanceId: record.id,
          eventType: AttendanceEventType.END_OF_DAY_OUT,
          scannedAt,
          method,
        },
      });

      const working = calculateWorkingHoursFromEvents({
        morningIn: record.morningIn,
        lunchOut: record.lunchOut,
        afternoonIn: record.afternoonIn,
        endOut: scannedAt,
      });

      // Keep the derived session statuses and 8-hour columns in sync with the
      // timestamps this early check-out just wrote.
      const nextScans = {
        morningIn: record.morningIn,
        lunchOut: record.lunchOut,
        afternoonIn: record.afternoonIn,
        endOut: scannedAt,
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

      const updated = await tx.attendance.update({
        where: { id: record.id },
        data: {
          endOut: scannedAt,
          status: AttendanceStatus.EARLY_LEAVE,
          note: reason,
          workSchedule,
          totalWorkingMinutes: working.totalMinutes,
          ...derivedAttendanceUpdate(evaluation, nextScans),
        },
      });

      return { event, status: updated.status, workingMinutes: working.totalMinutes };
    });

    // 7. Notify via Telegram (fire-and-forget; must not break the check-out).
    sendAttendanceAlert({
      action: session === "lunch" ? "lunchOut" : "endOut",
      staffName: user.name,
      time: formatPhnomPenhTime(result.event.scannedAt),
      date: getPhnomPenhDateString(result.event.scannedAt),
      status: result.status.toLowerCase(),
      note:
        session === "lunch"
          ? `Early lunch check-out: ${reason}`
          : `Early check-out: ${reason}`,
      source:
        method === AttendanceMethod.FACE
          ? "face"
          : method === AttendanceMethod.QR
            ? "qr"
            : "quick",
      location: buildVerifiedAttendanceLocation(
        location,
        locationResult.distanceMeters,
        locationResult.nearestName
      ),
    }).catch((error) => {
      console.error("[early-checkout] Telegram notification failed:", error);
    });

    return {
      success: true,
      message:
        session === "lunch"
          ? "Early lunch check-out recorded successfully."
          : "Early check-out recorded successfully.",
      data: {
        eventType: result.event.eventType,
        scannedAt: result.event.scannedAt.toISOString(),
        status: result.status,
        totalWorkingMinutes: result.workingMinutes,
      },
    };
  } catch (error) {
    if (error instanceof EarlyCheckoutError) {
      return failure(error.code, error.message);
    }

    // Unique constraint => the event was created concurrently.
    if (
      error instanceof Error &&
      ((error as { code?: string }).code === "P2002" ||
        error.message.includes("Unique constraint"))
    ) {
      return failure(
        EarlyCheckoutErrorCode.ALREADY_CHECKED_OUT,
        "You have already checked out today.",
      );
    }

    if ((error as { code?: string })?.code === "P2034") {
      return failure(
        EarlyCheckoutErrorCode.CONFLICT,
        "Another request was recorded at the same time. Please try again.",
      );
    }

    console.error("[early-checkout] recordEarlyCheckout failed:", error);
    return failure(
      EarlyCheckoutErrorCode.INTERNAL_ERROR,
      "Early check-out could not be recorded. Please try again.",
    );
  }
}