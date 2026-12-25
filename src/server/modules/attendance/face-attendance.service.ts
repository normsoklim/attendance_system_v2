// src/server/modules/attendance/face-attendance.service.ts
// Face-recognition attendance engine.
//
// The employee looks at the camera ONCE. The browser turns the live frame into a
// 128-D face descriptor using the face-api.js models in
// `public/models/face-recognition/`. This service then:
//   1. Verifies the descriptor against the employee's encrypted FaceProfile
//      template (1:1 verification) — see lib/face/recognition.
//   2. Records a FaceVerificationLog (only non-biometric metadata).
//   3. If (and only if) the face matches, records ONE attendance event for the
//      current time window with method = FACE, recalculating status/working hours
//      exactly like the mobile (GPS) flow — but without a geofence.
//
// The browser NEVER decides which attendance event to record, and a face match
// is required before any attendance is written.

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
import { verifyFaceDescriptor } from "@/lib/face/recognition";
import { FACE_DESCRIPTOR_DIMENSIONS } from "@/lib/face/recognition";
import { calculateMobileAttendanceStatus } from "./attendance-status";
import { calculateWorkingHoursFromEvents } from "./attendance-calculator";
import { evaluateAttendanceRecord } from "./attendance-evaluation";
import { derivedAttendanceUpdate } from "./session-status";
import {
  ATTENDANCE_ACTION_LABELS,
  DEFAULT_ATTENDANCE_SCHEDULE,
  getAttendanceAction,
  LUNCH_WINDOW_END_MINUTES,
  type AttendanceScheduleTimes,
} from "./utils/attendanceAction";
import { getNextUpcomingEvent } from "./utils/attendanceSchedule";
import {
  formatPhnomPenhTime,
  getPhnomPenhDateString,
  getPhnomPenhMinutes,
  getPhnomPenhWorkDate,
  timeToMinutes,
} from "./utils/phnomPenhTime";
import { getEffectiveWorkSchedule } from "./mobile-attendance.service";
import { getEventLateAfterMinutes } from "./utils/attendanceData";
import {
  buildVerifiedAttendanceLocation,
  validateOfficeLocation,
} from "./utils/office-location";

/** Error codes returned by the face attendance endpoint. */
export enum FaceAttendanceErrorCode {
  UNAUTHORIZED = "UNAUTHORIZED",
  EMPLOYEE_NOT_FOUND = "EMPLOYEE_NOT_FOUND",
  ACCOUNT_INACTIVE = "ACCOUNT_INACTIVE",
  INVALID_DESCRIPTOR = "INVALID_DESCRIPTOR",
  NOT_ENROLLED = "NOT_ENROLLED",
  TEMPLATE_UNAVAILABLE = "TEMPLATE_UNAVAILABLE",
  FACE_NOT_RECOGNIZED = "FACE_NOT_RECOGNIZED",
  NON_WORKING_DAY = "NON_WORKING_DAY",
  NO_SCHEDULED_ACTION = "NO_SCHEDULED_ACTION",
  ALREADY_RECORDED = "ALREADY_RECORDED",
  ON_LEAVE = "ON_LEAVE",
  REASON_REQUIRED = "REASON_REQUIRED",
  CONFLICT = "CONFLICT",
  INTERNAL_ERROR = "INTERNAL_ERROR",
  LOCATION_REJECTED = "LOCATION_REJECTED",
}

export type FaceAttendanceSuccess = {
  success: true;
  outcome: "recorded";
  message: string;
  data: {
    eventType: AttendanceEventType;
    scannedAt: string;
    status: AttendanceStatus;
    totalWorkingMinutes: number;
    nextAction: AttendanceEventType | null;
    /** Cosine similarity of the accepted match, for diagnostics/audit. */
    similarity: number;
  };
};

/**
 * Returned when the face matched but there is no normal attendance event to
 * record (the current window is closed or already recorded) and the employee is
 * eligible for an EARLY check-out. The client shows a confirmation asking
 * whether they want to leave before their scheduled end-of-day time; nothing is
 * recorded until they explicitly confirm and provide a reason.
 */
export type FaceEarlyCheckoutPrompt = {
  success: true;
  outcome: "early_checkout_prompt";
  message: string;
  data: {
    /** Scheduled end-of-day check-out time (HH:MM, company local time). */
    scheduledEndOfDay: string;
    /** Current local time, formatted for display. */
    localTime: string;
    /**
     * Which early check-out boundary this prompt is for. "lunch" = an early
     * lunch check-out (late morning), "end-of-day" = leaving before the normal
     * end-of-day time. Defaults to "end-of-day" when omitted.
     */
    session?: "lunch" | "end-of-day";
  };
};

export type FaceAttendanceFailure = {
  success: false;
  code: FaceAttendanceErrorCode;
  message: string;
};

export type FaceAttendanceResult =
  | FaceAttendanceSuccess
  | FaceEarlyCheckoutPrompt
  | FaceAttendanceFailure;

export type FaceAttendanceInput = {
  employeeId: string;
  descriptor: number[];
  location?: { latitude: number; longitude: number; accuracy?: number };
  /**
   * Explanation for a late morning/afternoon check-in. Required by the server
   * when the face scan resolves to a late check-in; the client prompts the
   * employee to choose/type a reason and resubmits with it.
   */
  reason?: string;
};

/** Roles allowed to record their own attendance by face. */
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
class FaceAttendanceError extends Error {
  constructor(
    readonly code: FaceAttendanceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "FaceAttendanceError";
  }
}

function failure(
  code: FaceAttendanceErrorCode,
  message: string,
): FaceAttendanceFailure {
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

/** Record a FaceVerificationLog row; never throws (audit must not break a scan). */
async function logVerification(params: {
  userId: string;
  outcome:
    | "VERIFIED"
    | "LIVENESS_FAILED"
    | "RECOGNITION_FAILED"
    | "NOT_ENROLLED"
    | "SESSION_INVALID"
    | "CAMERA_ERROR";
  reason?: string | null;
}): Promise<void> {
  try {
    await prisma.faceVerificationLog.create({
      data: {
        userId: params.userId,
        outcome: params.outcome,
        reason: params.reason ?? null,
        method: AttendanceMethod.FACE,
      },
    });
  } catch (error) {
    console.error("[face-attendance] failed to write verification log:", error);
  }
}

function isFaceRecognitionConfiguredError(reason: string): boolean {
  // When the server has no encryption key configured, the stored template can't
  // be decrypted. Surface a distinct, actionable message.
  return reason === "NOT_CONFIGURED";
}

/**
 * Verify a face descriptor and, on success, record the current attendance event.
 *
 * All business rules live here; the route only authenticates and forwards the
 * descriptor produced in the browser.
 */
export async function recordFaceAttendance(
  input: FaceAttendanceInput,
): Promise<FaceAttendanceResult> {
  const { employeeId, descriptor, reason } = input;
  const trimmedReason = reason?.trim();

  // 1. Validate the descriptor shape before doing any DB work.
  if (
    !Array.isArray(descriptor) ||
    descriptor.length !== FACE_DESCRIPTOR_DIMENSIONS ||
    !descriptor.every((value) => typeof value === "number" && Number.isFinite(value))
  ) {
    return failure(
      FaceAttendanceErrorCode.INVALID_DESCRIPTOR,
      "The face scan did not produce a usable descriptor. Please try again.",
    );
  }

  // 2. Identify the employee and verify the account is active.
  const user = await prisma.user.findUnique({
    where: { id: employeeId },
    include: { userRoles: { include: { role: true } } },
  });

  if (!user) {
    return failure(FaceAttendanceErrorCode.EMPLOYEE_NOT_FOUND, "Employee not found.");
  }

  const roleName = getEmployeeRoleName(user);
  if (!roleName || !EMPLOYEE_ROLES.includes(roleName)) {
    return failure(
      FaceAttendanceErrorCode.ACCOUNT_INACTIVE,
      "Only active employee accounts can record attendance.",
    );
  }

  // 3. Validate the reported GPS location against the single allowed office.
  //    A face scan MUST carry a location — attendance can only be recorded
  //    inside the company geofence. A missing/invalid location is rejected so
  //    the check cannot be bypassed by omitting the field (or when the device
  //    fails to report GPS).
  if (
    !input.location ||
    !Number.isFinite(input.location.latitude) ||
    !Number.isFinite(input.location.longitude)
  ) {
    return failure(
      FaceAttendanceErrorCode.LOCATION_REJECTED,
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
      FaceAttendanceErrorCode.LOCATION_REJECTED,
      failureResult.message,
    );
  }

  // 4. Verify the live descriptor against the enrolled template (1:1).
  const verification = await verifyFaceDescriptor({ userId: employeeId, descriptor });

  switch (verification.status) {
    case "NOT_ENROLLED":
      await logVerification({ userId: employeeId, outcome: "NOT_ENROLLED", reason: "No active face profile." });
      return failure(
        FaceAttendanceErrorCode.NOT_ENROLLED,
        "Your face has not been enrolled yet. Please complete face enrolment first.",
      );

    case "TEMPLATE_UNAVAILABLE":
      await logVerification({ userId: employeeId, outcome: "SESSION_INVALID", reason: verification.reason });
      return failure(
        FaceAttendanceErrorCode.TEMPLATE_UNAVAILABLE,
        isFaceRecognitionConfiguredError(verification.reason)
          ? "Face attendance is not configured on the server (missing encryption key). Contact your administrator."
          : "Your enrolled face template could not be read. Please re-enrol your face.",
      );

    case "NO_MATCH":
    case "AMBIGUOUS":
      await logVerification({
        userId: employeeId,
        outcome: "RECOGNITION_FAILED",
        reason: `similarity=${verification.similarity.toFixed(3)}`,
      });
      return failure(
        FaceAttendanceErrorCode.FACE_NOT_RECOGNIZED,
        "Your face did not match the enrolled profile. Look straight at the camera and try again.",
      );

    case "MATCH":
      break;
  }

  const similarity = verification.similarity;

  // 4. Load the schedule and confirm today is a working day.
  const schedule = await getSchedule();
  const workDate = getPhnomPenhWorkDate();

  if (!isWorkingDay(schedule.workingDays, workDate)) {
    return failure(
      FaceAttendanceErrorCode.NON_WORKING_DAY,
      "Today is not a working day according to the company schedule.",
    );
  }

  // 5b. Reject attendance if the employee has an approved leave/permission for today.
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
      FaceAttendanceErrorCode.ON_LEAVE,
      "You are on approved leave today and cannot check in or check out. Please contact HR if this is incorrect."
    );
  }

  // 5c. Resolve the employee's effective work schedule for today.
  const workSchedule = await getEffectiveWorkSchedule(employeeId, workDate);

  const scannedAt = new Date();

  // 6. Determine the attendance action from the current Cambodia time.
  const action = getAttendanceAction(scannedAt, schedule, workSchedule);

  // 7. Decide whether to record the normal action or offer an EARLY check-out.
  //    When there is no NEW normal event to record (the current window is closed
  //    or already recorded) but the employee has checked in, has not checked out
  //    yet, and it is still before the scheduled end-of-day time, we let them
  //    confirm an early check-out instead of silently rejecting the scan.
  const existingAttendance = await prisma.attendance.findUnique({
    where: { userId_workDate: { userId: employeeId, workDate } },
    include: { events: true },
  });

  const recordedEventTypes = new Set(
    existingAttendance?.events.map((event) => event.eventType) ?? [],
  );
  const hasPendingNormalAction = action !== null && !recordedEventTypes.has(action);

  if (!hasPendingNormalAction) {
    const nowMinutes = getPhnomPenhMinutes(scannedAt);
    const endOfDayStart = timeToMinutes(schedule.endOfDayCheckOutTime);
    const checkedIn = !!existingAttendance?.morningIn;
    // A half-day morning employee finishes the day at lunch check-out; after
    // that the shift is complete and they must not be offered an early
    // end-of-day check-out prompt.
    const checkedOut =
      workSchedule === WorkSchedule.MORNING_SHIFT
        ? !!existingAttendance?.lunchOut ||
          recordedEventTypes.has(AttendanceEventType.LUNCH_OUT)
        : !!existingAttendance?.endOut ||
          recordedEventTypes.has(AttendanceEventType.END_OF_DAY_OUT);

    if (checkedIn && !checkedOut && nowMinutes < endOfDayStart) {
      await logVerification({
        userId: employeeId,
        outcome: "VERIFIED",
        reason: `similarity=${similarity.toFixed(3)}; early_checkout_prompt`,
      });

      // Before the lunch window this is an early LUNCH check-out; otherwise it
      // is an early END-OF-DAY check-out. The client uses this to show the
      // matching reason dialog.
      const session: "lunch" | "end-of-day" =
        nowMinutes < timeToMinutes(schedule.lunchCheckOutTime)
          ? "lunch"
          : "end-of-day";

      return {
        success: true,
        outcome: "early_checkout_prompt",
        message:
          session === "lunch"
            ? "Do you want to record an early lunch check-out?"
            : "You are checking out before your scheduled end time. Do you want to record an early check-out?",
        data: {
          scheduledEndOfDay: schedule.endOfDayCheckOutTime,
          localTime: formatPhnomPenhTime(scannedAt),
          session,
        },
      };
    }

    if (!action) {
      return failure(
        FaceAttendanceErrorCode.NO_SCHEDULED_ACTION,
        "No attendance event is active at this time. Please try again during the correct window.",
      );
    }

    return failure(
      FaceAttendanceErrorCode.ALREADY_RECORDED,
      `${ATTENDANCE_ACTION_LABELS[action]} has already been recorded today.`,
    );
  }

  // Guard for the type system: hasPendingNormalAction guarantees a non-null action.
  if (!action) {
    return failure(
      FaceAttendanceErrorCode.NO_SCHEDULED_ACTION,
      "No attendance event is active at this time. Please try again during the correct window.",
    );
  }

  // 7b. A late morning OR afternoon check-in must include a reason. The client
  //     prompts the employee to choose/type one and resubmits; reject if missing.
  //     The afternoon Late threshold comes from the shared Afternoon Session rule
  //     (Late after 13:30) so every check-in feature classifies it identically.
  const scanMinutes = getPhnomPenhMinutes(scannedAt);
  const lateAfterMinutes = timeToMinutes(schedule.lateAfter);
  const afternoonLateAfterMinutes =
    getEventLateAfterMinutes(AttendanceEventType.AFTERNOON_IN) ??
    timeToMinutes(schedule.afternoonCheckInTime);

  const isLateMorningIn =
    action === AttendanceEventType.MORNING_IN && scanMinutes > lateAfterMinutes;
  const isLateAfternoonIn =
    action === AttendanceEventType.AFTERNOON_IN && scanMinutes > afternoonLateAfterMinutes;

  if ((isLateMorningIn || isLateAfternoonIn) && !trimmedReason) {
    return failure(
      FaceAttendanceErrorCode.REASON_REQUIRED,
      isLateAfternoonIn
        ? "A reason is required for a late afternoon check-in."
        : "A reason is required for a late morning check-in.",
    );
  }

  // 8. Persist the event transactionally (with a retry on serialization conflicts).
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

          // Reject duplicates inside the transaction (protects against races and
          // double camera submissions for the same window).
          if (attendance.events.some((event) => event.eventType === action)) {
            throw new FaceAttendanceError(
              FaceAttendanceErrorCode.ALREADY_RECORDED,
              `${ATTENDANCE_ACTION_LABELS[action]} has already been recorded today.`,
            );
          }

          const event = await tx.attendanceEvent.create({
            data: {
              attendanceId: attendance.id,
              eventType: action,
              scannedAt,
              method: AttendanceMethod.FACE,
            },
          });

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
          // face scan is stored exactly like a QR/GPS/quick scan.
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
              totalWorkingMinutes: working.totalMinutes,
              // Persist the late check-in explanation so it appears in reports.
              ...(trimmedReason ? { note: trimmedReason } : {}),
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
            status,
            recordedEventTypes,
            workingMinutes: working.totalMinutes,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

      // 8. Record the successful verification + send a Telegram alert.
      await logVerification({
        userId: employeeId,
        outcome: "VERIFIED",
        reason: `similarity=${similarity.toFixed(3)}`,
      });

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
          note: `${label} recorded (face recognition).`,
          source: "face",
          location: buildVerifiedAttendanceLocation(
            input.location,
            locationResult.distanceMeters,
            locationResult.nearestName
          ),
        }).catch((error) => {
          console.error("[face-attendance] Telegram notification failed:", error);
        });
      }

      const nextAction = getNextUpcomingEvent({
        workSchedule,
        recordedEventTypes: result.recordedEventTypes,
        schedule,
        now: new Date(),
      });

      return {
        success: true,
        outcome: "recorded",
        message: `${label} recorded successfully.`,
        data: {
          eventType: result.event.eventType,
          scannedAt: result.event.scannedAt.toISOString(),
          status: result.status,
          totalWorkingMinutes: result.workingMinutes,
          nextAction,
          similarity,
        },
      };
    } catch (error) {
      if (error instanceof FaceAttendanceError) {
        return failure(error.code, error.message);
      }

      if (
        error instanceof Error &&
        ((error as { code?: string }).code === "P2002" ||
          error.message.includes("Unique constraint"))
      ) {
        return failure(
          FaceAttendanceErrorCode.ALREADY_RECORDED,
          "This attendance event has already been recorded today.",
        );
      }

      if ((error as { code?: string })?.code === "P2034") {
        lastConflict = error;
        continue;
      }

      console.error("[face-attendance] recordFaceAttendance failed:", error);
      return failure(
        FaceAttendanceErrorCode.INTERNAL_ERROR,
        "Attendance could not be recorded. Please try again.",
      );
    }
  }

  if (lastConflict) {
    console.error("[face-attendance] transaction serialization conflict:", lastConflict);
    return failure(
      FaceAttendanceErrorCode.CONFLICT,
      "Another request was recorded at the same time. Please try again.",
    );
  }

  return failure(
    FaceAttendanceErrorCode.INTERNAL_ERROR,
    "Attendance could not be recorded. Please try again.",
  );
}

/** Whether the employee currently has an active, usable face profile. */
export async function getFaceEnrollmentStatus(userId: string): Promise<{
  enrolled: boolean;
  status: "ACTIVE" | "PENDING" | "REVOKED" | "NONE";
  modelVersion: string | null;
  enrolledAt: string | null;
}> {
  const profile = await prisma.faceProfile.findUnique({
    where: { userId },
    select: {
      status: true,
      modelVersion: true,
      enrolledAt: true,
      encryptedTemplate: true,
    },
  });

  if (!profile) {
    return { enrolled: false, status: "NONE", modelVersion: null, enrolledAt: null };
  }

  const enrolled = profile.status === "ACTIVE" && !!profile.encryptedTemplate;

  return {
    enrolled,
    status: profile.status,
    modelVersion: profile.modelVersion,
    enrolledAt: profile.enrolledAt ? profile.enrolledAt.toISOString() : null,
  };
}