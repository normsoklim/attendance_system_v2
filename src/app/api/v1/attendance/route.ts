// src/app/api/v1/attendance/route.ts

import { getStatusForCheckIn, formatCheckInLabel, minutesFromTime, shouldCountAbsenceForDate, WORK_RULES, isDayOff, isKhmerPublicHoliday } from "@/server/modules/attendance/utils/attendanceData";
import { prisma } from "@/server/database/prisma";
import { createAttendanceToken, verifyAttendanceToken } from "@/server/modules/attendance-token/qrToken";
import { AttendanceStatus, LeaveStatus, RoleName, WorkSchedule } from "@prisma/client";
import type { AttendanceAction, AttendanceLocation, AttendanceRecord, StaffMember } from "@/shared/types";
import { publicPermission } from "@/server/modules/permissions/permissionData";
import { loadPermissionUsageByYear } from "@/server/modules/permissions/permissionBalance";
import { listCorrections } from "@/server/modules/attendance-corrections/correctionData";
import { sendAttendanceAlert } from "@/server/integrations/notifications";
import { MAX_ATTENDANCE_REASON_LENGTH, requiresAttendanceReason } from "@/server/modules/attendance/utils/attendanceReason";
import { validateOfficeLocation } from "@/server/modules/attendance/utils/office-location";
import { evaluateAttendanceRecord } from "@/server/modules/attendance/attendance-evaluation";
import { derivedAttendanceUpdate } from "@/server/modules/attendance/session-status";
import { resolveEffectiveWorkSchedule } from "@/server/modules/attendance/effectiveWorkSchedule";
import { cookies } from "next/headers";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";
import {
  rateLimitAsync,
  clientIpFromHeaders,
  isWithinSizeLimit,
  RATE_LIMIT_PRESETS,
} from "@/server/security/rate-limit";

export const dynamic = "force-dynamic";

function nowInCambodia() {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date()).map((p) => [p.type, p.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    weekday: new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Phnom_Penh", weekday: "long",
    }).format(new Date()),
  };
}

function dateTimeInCambodia(date: string, time: string) {
  return new Date(`${date}T${time}:00+07:00`);
}

function timeInCambodia(value: Date | null) {
  if (!value) return undefined;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(value);
}

function publicAttendanceStatus(status: string): AttendanceRecord["status"] {
  return status.toLowerCase() as AttendanceRecord["status"];
}

function publicAttendanceNote(note?: string | null) {
  if (!note) return "";
  if (note.includes("Check-in reason:") || note.includes("Check-out reason:")) return note;

  const firstNote = note
    .replace(/^in-/, "")
    .split(" · ")[0]
    .split(" Â· ")[0]
    .trim();

  if (note.includes("out-Early")) return "Early check out";
  if (firstNote.startsWith("Early check in")) return "Early check in";
  if (firstNote.toLowerCase() === "on time") return "On Time";

  return firstNote;
}

function publicRecord(record: {
  id: string;
  userId: string;
  workDate?: Date | null;
  morningIn?: Date | null;
  lunchOut?: Date | null;
  afternoonIn?: Date | null;
  endOut?: Date | null;
  status: AttendanceStatus;
  note: string | null;
  createdAt: Date;
}): AttendanceRecord {
  const morningIn = record.morningIn ? timeInCambodia(record.morningIn) : undefined;
  const endOut = record.endOut ? timeInCambodia(record.endOut) : undefined;

  return {
    id: record.id,
    staffId: record.userId,
    morningIn,
    lunchOut: record.lunchOut ? timeInCambodia(record.lunchOut) : undefined,
    afternoonIn: record.afternoonIn ? timeInCambodia(record.afternoonIn) : undefined,
    endOut,
    // Legacy aliases. The four-scan fields above are the source of truth, but a
    // lot of UI (topbar notifications, sidebar counters, reports) still reads
    // checkIn/checkOut, so keep them in sync with morningIn/endOut.
    checkIn: morningIn,
    checkOut: endOut,
    status: publicAttendanceStatus(record.status),
    note: publicAttendanceNote(record.note),
    // The attendance day is the work date the row belongs to, NOT when the row
    // was inserted. Using createdAt could attribute a record to the wrong day
    // (e.g. a row created around midnight or backfilled later), which made the
    // employee's real work day look empty and counted them as absent.
    date: new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Phnom_Penh",
      year: "numeric", month: "2-digit", day: "2-digit",
    }).format(record.workDate ?? record.createdAt),
  };
}

function normalizeEmployeeType(value?: string | null) {
  return value === "intern" || value === "probation" || value === "regular" ? value : undefined;
}

function getUserRoleName(user: { userRoles: { role: { name: RoleName } }[] } | null): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

function isPastAutoAbsentCutoff() {
  const hour = Number(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date()));
  return hour >= 13;
}

function permissionCoversDate(permission: ReturnType<typeof publicPermission>, date: string) {
  return permission.status === "approved" && date >= permission.fromDate && date <= (permission.toDate || permission.fromDate);
}

function sanitizeAttendanceLocation(value: unknown): AttendanceLocation | undefined {
  if (!value || typeof value !== "object") return undefined;

  const payload = value as Partial<AttendanceLocation>;
  const rawLatitude = payload.latitude;
  const rawLongitude = payload.longitude;
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  const hasCoordinates = rawLatitude !== undefined || rawLongitude !== undefined;

  if (hasCoordinates && (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  )) {
    return undefined;
  }

  const nearestName = typeof payload.nearestName === "string" ? payload.nearestName.trim().slice(0, 80) || undefined : undefined;
  const warning = typeof payload.warning === "string" ? payload.warning.trim().slice(0, 160) || undefined : undefined;
  const source = payload.source === "gps" || payload.source === "stored" || payload.source === "unverified" ? payload.source : undefined;
  const verifiedAt = typeof payload.verifiedAt === "string" ? payload.verifiedAt.trim().slice(0, 40) || undefined : undefined;

  if (!hasCoordinates && !nearestName && !warning) {
    return undefined;
  }

  const accuracyM = Number(payload.accuracyM);
  const distanceM = Number(payload.distanceM);

  return {
    latitude: hasCoordinates ? latitude : undefined,
    longitude: hasCoordinates ? longitude : undefined,
    accuracyM: Number.isFinite(accuracyM) && accuracyM >= 0 ? Math.round(accuracyM) : undefined,
    nearestName,
    distanceM: Number.isFinite(distanceM) && distanceM >= 0 ? Math.round(distanceM) : undefined,
    insideApprovedArea: typeof payload.insideApprovedArea === "boolean" ? payload.insideApprovedArea : undefined,
    source,
    verifiedAt,
    warning,
  };
}

async function publicSnapshot(scope: "startup" | "full" = "full") {
  const current = nowInCambodia();
  const monthStart = new Date(`${current.date.slice(0, 8)}01T00:00:00+07:00`);
  const [users, records, permissions, corrections] = await Promise.all([
    prisma.user.findMany({
      select: {
        id: true,
        name: true,
        phone: true,
        createdAt: true,
        department: { select: { name: true } },
        profile: {
          select: {
            name: true,
            email: true,
            phone: true,
            gender: true,
            dateOfBirth: true,
            address: true,
            position: true,
            employeeType: true,
            workSchedule: true,
            photoUrl: true,
          },
        },
        userRoles: { include: { role: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.attendance.findMany({
      where: scope === "startup" ? { createdAt: { gte: monthStart } } : undefined,
      select: {
        id: true,
        userId: true,
        workDate: true,
        morningIn: true,
        lunchOut: true,
        afternoonIn: true,
        endOut: true,
        status: true,
        note: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.leaveRequest.findMany({
      select: {
        id: true,
        userId: true,
        type: true,
        days: true,
        startDate: true,
        endDate: true,
        returnDate: true,
        reason: true,
        requesterEmail: true,
        documentUrl: true,
        managerComment: true,
        reviewedBy: true,
        reviewedAt: true,
        readAt: true,
        status: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    listCorrections(),
  ]);

  const usageByUser = await loadPermissionUsageByYear(Number(current.date.slice(0, 4)));

  const staff: StaffMember[] = users
    .filter((user) => {
      const userRoleName = getUserRoleName(user);
      return (
        userRoleName === RoleName.STAFF ||
        userRoleName === RoleName.INTERNSHIP ||
        userRoleName === RoleName.HR ||
        userRoleName === RoleName.NOT_YET_ROLE ||
        userRoleName === RoleName.ADMIN ||
        userRoleName === RoleName.BOSS ||
        userRoleName === RoleName.SUPER_ADMIN
      );
    })
    .map((user) => {
      const savedProfile = user.profile;
      const userRoleName = getUserRoleName(user);
      const employeeType = normalizeEmployeeType(savedProfile?.employeeType) || "regular";
      const isIntern =
        userRoleName === RoleName.INTERNSHIP ||
        employeeType === "intern" ||
        savedProfile?.position === "Internship";
      return {
        id:           user.id,
        name:         savedProfile?.name || user.name,
        appRole:      userRoleName === RoleName.ADMIN
          ? "boss"
          : userRoleName === RoleName.BOSS
            ? "boss"
            : userRoleName === RoleName.HR
              ? "hr"
              : userRoleName === RoleName.INTERNSHIP
                ? "intern"
                : userRoleName === RoleName.NOT_YET_ROLE
                  ? "not_yet_role"
                  : userRoleName === RoleName.SUPER_ADMIN
                    ? "super_admin"
                    : "staff",
        role:         savedProfile?.position || (employeeType === "intern" ? "Internship" : userRoleName === RoleName.ADMIN ? "Boss" : userRoleName === RoleName.BOSS ? "Boss" : userRoleName === RoleName.HR ? "Admin" : userRoleName === RoleName.SUPER_ADMIN ? "Super Admin" : userRoleName === RoleName.INTERNSHIP ? "Internship" : userRoleName === RoleName.NOT_YET_ROLE ? "Not yet role" : "Staff"),
        department:   user.department?.name || (userRoleName === RoleName.HR ? "Administration" : "General"),
        cardId:       user.id.slice(-8).toUpperCase(),
        employeeType,
        workSchedule: savedProfile?.workSchedule || "NORMAL",
        permissionUsedDays: usageByUser.get(user.id)?.used ?? 0,
        permissionBreakdown: usageByUser.get(user.id)?.breakdown,
        permissionExempt: usageByUser.get(user.id)?.exempt ?? false,
        joinDate:     user.createdAt.toISOString().slice(0, 10),
        photoUrl:     savedProfile?.photoUrl || undefined,
        email:        savedProfile?.email || undefined,
        phone:        savedProfile?.phone || user.phone || undefined,
        gender:       savedProfile?.gender || undefined,
        dateOfBirth:  savedProfile?.dateOfBirth || undefined,
        address:      savedProfile?.address || undefined,
      };
    });
  const publicRecords = records.map(publicRecord);
  const publicPermissions = permissions.map(publicPermission);
  const shouldMarkAbsent = isPastAutoAbsentCutoff() && !isDayOff(current.date, current.weekday);

  if (shouldMarkAbsent) {
    staff.forEach((member) => {
      const hasRecord = publicRecords.some((record) => record.staffId === member.id && record.date === current.date);
      const hasPermission = publicPermissions.some((permission) => permission.staffId === member.id && permissionCoversDate(permission, current.date));
      if (!hasRecord && !hasPermission && shouldCountAbsenceForDate(member, publicRecords, current.date)) {
        publicRecords.push({
          id: `auto-absent-${member.id}-${current.date}`,
          staffId: member.id,
          date: current.date,
          morningIn: undefined,
          lunchOut: undefined,
          afternoonIn: undefined,
          endOut: undefined,
          status: "absent",
          note: "Auto absent - no check-in after cutoff.",
        });
      }
    });
  }

  return {
    users: [],
    profiles: [],
    staff,
    records:     publicRecords,
    permissions: publicPermissions,
    corrections,
    workRules:   WORK_RULES,
  };
}

export async function GET(request: Request) {
  try {
    const scope = new URL(request.url).searchParams.get("scope") === "startup" ? "startup" : "full";
    return Response.json(await publicSnapshot(scope));
  } catch (error) {
    console.error("[attendance] GET failed:", error);
    return Response.json({ users: [], profiles: [], staff: [], records: [], permissions: [], corrections: [], workRules: WORK_RULES });
  }
}

async function getSessionUserId(): Promise<string | null> {
  try {
    const store = await cookies();
    const cookie = store.get(SESSION_COOKIE_KEY);
    if (!cookie) return null;
    const parsed = JSON.parse(decodeURIComponent(cookie.value));
    return parsed?.user?.id ?? null;
  } catch {
    return null;
  }
}

const STATUS_EDIT_ROLES: RoleName[] = [
  RoleName.BOSS,
  RoleName.ADMIN,
  RoleName.SUPER_ADMIN,
  RoleName.HR,
];

/**
 * Update an existing attendance record's status.
 *
 * Only the status column is touched — check-in/out timestamps, notes, work
 * schedule and the (userId, workDate) uniqueness are all preserved. The row is
 * validated against the AttendanceStatus enum and the caller's role.
 */
export async function PATCH(request: Request) {
  try {
    const actorId = await getSessionUserId();
    if (!actorId) {
      return Response.json({ message: "Authentication required." }, { status: 401 });
    }

    const actor = await prisma.user.findUnique({
      where: { id: actorId },
      include: { userRoles: { include: { role: true } } },
    });
    const actorRole = getUserRoleName(actor);
    if (!actorRole || !STATUS_EDIT_ROLES.includes(actorRole)) {
      return Response.json(
        { message: "You are not allowed to change attendance status." },
        { status: 403 }
      );
    }

    let body: { recordId?: unknown; status?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return Response.json({ message: "Invalid request body." }, { status: 400 });
    }

    const recordId = typeof body.recordId === "string" ? body.recordId.trim() : "";
    const rawStatus = typeof body.status === "string" ? body.status.trim().toUpperCase() : "";

    if (!recordId || !rawStatus) {
      return Response.json(
        { message: "recordId and status are required." },
        { status: 400 }
      );
    }

    const allowed = Object.values(AttendanceStatus) as string[];
    if (!allowed.includes(rawStatus)) {
      return Response.json(
        { message: `Invalid attendance status. Allowed values: ${allowed.join(", ")}.` },
        { status: 400 }
      );
    }

    const existing = await prisma.attendance.findUnique({
      where: { id: recordId },
      select: { id: true },
    });
    if (!existing) {
      return Response.json({ message: "Attendance record not found." }, { status: 404 });
    }

    const record = await prisma.attendance.update({
      where: { id: recordId },
      data: { status: rawStatus as AttendanceStatus },
    });

    return Response.json({
      record: publicRecord(record),
      snapshot: await publicSnapshot(),
    });
  } catch (error) {
    console.error("[attendance] PATCH failed:", error);
    return Response.json(
      { message: "Attendance status could not be updated." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    // Request size guard + per-IP rate limiting (anti-abuse / brute force).
    if (!isWithinSizeLimit(request.headers, 16 * 1024)) {
      return Response.json({ message: "Request body is too large." }, { status: 413 });
    }
    const ip = clientIpFromHeaders(request.headers);
    const [limitCount, windowMs] = RATE_LIMIT_PRESETS.attendance;
    const limit = await rateLimitAsync(`attendance:${ip}`, limitCount, windowMs);
    if (limit.status === "denied") {
      console.warn("[attendance] rate limit exceeded:", { ip });
      return Response.json(
        { message: "Too many attendance requests. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }
    return await submitAttendanceRequest(request);
  } catch (error) {
    console.error("[attendance] POST failed:", error);
    if (error instanceof SyntaxError) {
      return Response.json({ message: "Invalid attendance request." }, { status: 400 });
    }
    return Response.json({ message: "Attendance could not be confirmed. Please check your attendance history before trying again. If no record appears, retry when the server connection is restored." }, { status: 503 });
  }
}

async function submitAttendanceRequest(request: Request) {
  const body = (await request.json()) as {
    userId?: string;
    action?: AttendanceAction;
    time?: string;
    qrToken?: string;
    emergencyKeyHolderMissing?: boolean;
    locationWarning?: string;
    reason?: string;
    location?: AttendanceLocation;
  };
  console.log("[attendance] POST received", {
    userId: body.userId,
    action: body.action,
    hasQrToken: !!body.qrToken,
    qrTokenPrefix: body.qrToken?.slice(0, 24),
    emergencyKeyHolderMissing: !!body.emergencyKeyHolderMissing,
  });

  if (!body.userId || !body.action) {
    return Response.json({ message: "Missing userId or action." }, { status: 400 });
  }

  const OFFICE_QR_MORNING_IN = createAttendanceToken("morningIn");
  const OFFICE_QR_LUNCH_OUT = createAttendanceToken("lunchOut");
  const OFFICE_QR_AFTERNOON_IN = createAttendanceToken("afternoonIn");
  const OFFICE_QR_END_OUT = createAttendanceToken("endOut");

  const isForeverToken =
    body.qrToken === OFFICE_QR_MORNING_IN ||
    body.qrToken === OFFICE_QR_LUNCH_OUT ||
    body.qrToken === OFFICE_QR_AFTERNOON_IN ||
    body.qrToken === OFFICE_QR_END_OUT;

  const isEmergencyKeyHolderMorningIn = body.action === "morningIn" && body.emergencyKeyHolderMissing === true;
  const isValidToken = isEmergencyKeyHolderMorningIn || isForeverToken || verifyAttendanceToken(body.qrToken, body.action);
  console.log("[attendance] QR validation", {
    action: body.action,
    isEmergencyKeyHolderMorningIn,
    isForeverToken,
    isValidToken,
  });

  if (!isValidToken) {
    const actionLabels: Record<AttendanceAction, string> = {
      morningIn: "Morning In",
      lunchOut: "Lunch Out",
      afternoonIn: "Afternoon In",
      endOut: "End Out",
    };
    return Response.json(
      { message: `Valid ${actionLabels[body.action]} QR code is required.` },
      { status: 403 }
    );
  }

  const user = await prisma.user.findUnique({ where: { id: body.userId }, include: { profile: true, userRoles: { include: { role: true } } } });
  if (!user) {
    return Response.json({ message: "User not found." }, { status: 404 });
  }

  const userRoleName = getUserRoleName(user);
  if (userRoleName !== RoleName.STAFF && userRoleName !== RoleName.HR) {
    return Response.json({ message: "Only staff and HR can check in/out." }, { status: 403 });
  }

  const current = nowInCambodia();

  // Reject attendance if the employee has an approved leave/permission for today.
  const leaveStart = new Date(`${current.date}T00:00:00+07:00`);
  const leaveEnd = new Date(`${current.date}T23:59:59+07:00`);

  const approvedLeave = await prisma.leaveRequest.findFirst({
    where: {
      userId: user.id,
      status: LeaveStatus.APPROVED,
      startDate: { lte: leaveEnd },
      endDate: { gte: leaveStart },
    },
  });

  if (approvedLeave) {
    return Response.json(
      { message: "You are on approved leave today and cannot check in or check out. Please contact HR if this is incorrect." },
      { status: 409 }
    );
  }

  const attendanceLocation = sanitizeAttendanceLocation(body.location);

  // Validate location against the single allowed office
  if (attendanceLocation?.latitude !== undefined && attendanceLocation?.longitude !== undefined) {
    const locationResult = validateOfficeLocation(
      attendanceLocation.latitude,
      attendanceLocation.longitude,
      attendanceLocation.accuracyM
    );
    if (!locationResult.ok) {
      const failureResult = locationResult as { ok: false; code: string; message: string };
      return Response.json({ message: failureResult.message }, { status: 400 });
    }
  }

  if (WORK_RULES.dayOff.includes(current.weekday)) {
    return Response.json({ message: `${current.weekday} is a day off.` }, { status: 409 });
  }
  const holiday = isKhmerPublicHoliday(current.date);
  if (holiday) {
    return Response.json({ message: `${holiday.nameEn || holiday.nameKm} is a public holiday.` }, { status: 409 });
  }

  const time = body.time || current.time;
  if (body.reason !== undefined && typeof body.reason !== "string") {
    return Response.json({ message: "Reason must be text." }, { status: 400 });
  }
  const reason = body.reason?.trim() || "";
  if (reason.length > MAX_ATTENDANCE_REASON_LENGTH) {
    return Response.json({ message: `Reason must be ${MAX_ATTENDANCE_REASON_LENGTH} characters or fewer.` }, { status: 400 });
  }
  if (requiresAttendanceReason(body.action, time) && !reason) {
    return Response.json({ message: "Please provide your attendance reason." }, { status: 400 });
  }
  const todayStart = new Date(`${current.date}T00:00:00+07:00`);
  const todayEnd   = new Date(`${current.date}T23:59:59+07:00`);
  const workDate = new Date(`${current.date}T00:00:00+07:00`);

  const existing = await prisma.attendance.findFirst({
    where: {
      userId: user.id,
      createdAt: { gte: todayStart, lte: todayEnd },
    },
  });

  const approvedScheduleRequest = await prisma.workScheduleRequest.findFirst({
    where: { userId: user.id, workDate, status: "APPROVED" },
    orderBy: { reviewedAt: "desc" },
  });
  const workSchedule: WorkSchedule = resolveEffectiveWorkSchedule({
    approvedRequest: approvedScheduleRequest?.schedule,
    attendanceSchedule: existing?.workSchedule,
    profileSchedule: user.profile?.workSchedule,
  });

  // Half-day shifts only allow their required scan events.
  if (workSchedule === WorkSchedule.MORNING_SHIFT) {
    if (body.action === "afternoonIn" || body.action === "endOut") {
      return Response.json(
        { message: "Your morning shift is complete for today." },
        { status: 409 }
      );
    }
  } else if (workSchedule === WorkSchedule.AFTERNOON_SHIFT) {
    if (body.action === "morningIn" || body.action === "lunchOut") {
      return Response.json(
        { message: "Your afternoon shift has not started yet." },
        { status: 409 }
      );
    }
  }

  const actionFieldMap: Record<AttendanceAction, { field: string; label: string }> = {
    morningIn:   { field: "morningIn",   label: "Morning In" },
    lunchOut:    { field: "lunchOut",    label: "Lunch Out" },
    afternoonIn: { field: "afternoonIn", label: "Afternoon In" },
    endOut:      { field: "endOut",      label: "End Out" },
  };

  const fieldInfo = actionFieldMap[body.action];

  const existingValue = (existing as any)?.[fieldInfo.field];
  if (existingValue) {
    return Response.json(
      { message: `${user.name} already recorded ${fieldInfo.label} at ${timeInCambodia(existingValue)}.` },
      { status: 409 }
    );
  }

  if (body.action === "endOut" && existing && !existing.morningIn) {
    return Response.json({ message: "Must record morning in before end out." }, { status: 409 });
  }
  if (body.action === "afternoonIn" && existing && !existing.lunchOut) {
    return Response.json({ message: "Must record lunch out before afternoon in." }, { status: 409 });
  }
  if (body.action === "lunchOut" && existing && !existing.morningIn) {
    return Response.json({ message: "Must record morning in before lunch out." }, { status: 409 });
  }

  const scanTime = dateTimeInCambodia(current.date, time);
  const status = getStatusForCheckIn(time);
  const statusNote = status === "late" ? `in-${formatCheckInLabel(time)}` : formatCheckInLabel(time);
  const note = reason ? `${statusNote} · ${fieldInfo.label} reason: ${reason}` : statusNote;

  // Rebuild the four session statuses and the 8-hour calculation from the
  // timestamps this scan produces, so this legacy QR path stores exactly the
  // same derived columns as the scan service.
  const nextScans = {
    morningIn: body.action === "morningIn" ? scanTime : (existing?.morningIn ?? null),
    lunchOut: body.action === "lunchOut" ? scanTime : (existing?.lunchOut ?? null),
    afternoonIn: body.action === "afternoonIn" ? scanTime : (existing?.afternoonIn ?? null),
    endOut: body.action === "endOut" ? scanTime : (existing?.endOut ?? null),
  };
  const evaluation = evaluateAttendanceRecord(nextScans, scanTime, {
    morningCloseMinutes: minutesFromTime(WORK_RULES.lunch),
    lunchCloseMinutes: minutesFromTime(WORK_RULES.lunch),
    afternoonCloseMinutes: minutesFromTime(WORK_RULES.end),
    absentDetectionMinutes: minutesFromTime(WORK_RULES.start),
    lateAfterMinutes: minutesFromTime(WORK_RULES.onTimeUntil),
    workSchedule,
    workDate,
  });

  const updateData: any = {
    [fieldInfo.field]: scanTime,
    status: status === "late" ? AttendanceStatus.LATE : AttendanceStatus.PRESENT,
    note,
    workSchedule,
    ...derivedAttendanceUpdate(evaluation, nextScans),
  };

  const record = existing
    ? await prisma.attendance.update({
        where: { id: existing.id },
        data: updateData,
      })
    : await prisma.attendance.create({
        data: {
          userId: user.id,
          workDate,
          ...updateData,
        },
      });

  // Skip afternoon check-in notification if a morning check-in already exists
  // (only the first check-in of the day notifies).
  const hasMorningIn = existing?.morningIn;
  const shouldNotify =
    body.action !== "afternoonIn" || !hasMorningIn;

  if (shouldNotify) {
    sendAttendanceAlert({
      action: body.action,
      staffName: user.profile?.name || user.name,
      time: timeInCambodia(record[fieldInfo.field] as Date),
      date: current.date,
      status: record.status.toLowerCase(),
      note: statusNote,
      reason,
      location: attendanceLocation,
      source: "qr",
    }).catch((err) => {
      console.error(`[attendance] Telegram ${fieldInfo.label} notification failed:`, err);
    });
  }

  return Response.json({
    staff:    { id: user.id, name: user.profile?.name || user.name },
    user,
    record:   publicRecord(record),
    snapshot: await publicSnapshot(),
  });
}
