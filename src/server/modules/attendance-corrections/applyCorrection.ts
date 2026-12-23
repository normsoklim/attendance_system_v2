// src/server/modules/attendance-corrections/applyCorrection.ts
//
// Applies an approved attendance-correction request to the Attendance table.
// Shared by the REST route and the Telegram webhook so both paths behave
// identically. Returns an error descriptor when the correction cannot be
// applied, or null on success.

import { AttendanceStatus } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { getStatusForCheckIn, minutesFromTime, WORK_RULES } from "@/server/modules/attendance/utils/attendanceData";
import { evaluateAttendanceRecord } from "@/server/modules/attendance/attendance-evaluation";
import { buildDerivedAttendanceColumns } from "@/server/modules/attendance/session-status";
import { getEffectiveWorkSchedule } from "@/server/modules/attendance/effectiveWorkSchedule";
import { dateTimeInCambodia } from "./correctionData";

export type ApplyCorrectionResult = { error: string; status: number } | null;

function isEventCorrection(reason?: string) {
  return !!reason && reason.toLowerCase().startsWith("joined event");
}

function isHalfDayCorrection(reason?: string) {
  return !!reason && reason.toLowerCase().includes("half day");
}

export async function applyCorrection(body: {
  id: string;
  actorName?: string;
  managerComment?: string;
}): Promise<ApplyCorrectionResult> {
  const rows = await prisma.$queryRaw<Array<{
    id: string;
    userId: string;
    date: Date;
    requestedCheckIn: Date | null;
    requestedLunchOut: Date | null;
    requestedAfternoonIn: Date | null;
    requestedCheckOut: Date | null;
    returnTime: string | null;
    reason: string;
  }>>`
    SELECT id, "userId", date, "requestedCheckIn", "requestedLunchOut", "requestedAfternoonIn", "requestedCheckOut", "returnTime", reason
    FROM "AttendanceCorrection"
    WHERE id = ${body.id}
    LIMIT 1
  `;

  const correction = rows[0];
  if (!correction) return { error: "Correction request not found.", status: 404 };

  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(correction.date);
  const dayStart = dateTimeInCambodia(date, "00:00");
  const dayEnd = dateTimeInCambodia(date, "23:59");

  const existing = await prisma.attendance.findFirst({
    where: {
      userId: correction.userId,
      createdAt: { gte: dayStart, lte: dayEnd },
    },
  });

  const eventCorrection = isEventCorrection(correction.reason);
  const halfDayCorrection = isHalfDayCorrection(correction.reason);
  // Event and half-day corrections may legitimately start mid-day, so they are
  // allowed to fall back to the standard work start time when no check-in is set.
  const specialCorrection = eventCorrection || halfDayCorrection;

  if (!existing && !correction.requestedCheckIn && !specialCorrection) {
    return { error: "A check-in time is required before check-out can be corrected.", status: 409 };
  }

  // Half-day event correction where the employee returns in the afternoon
  // (1:30 PM session): they only worked the morning, so the day must NOT get an
  // auto-assigned 5:00 PM end-of-day check-out — only the 08:00 check-in and the
  // 12:00 lunch break apply.
  const halfDayAfternoonReturn =
    halfDayCorrection && correction.returnTime === "afternoon";

  const checkIn = correction.requestedCheckIn || existing?.morningIn || (specialCorrection ? dateTimeInCambodia(date, WORK_RULES.start) : undefined);
  const lunchOut =
    correction.requestedLunchOut ||
    existing?.lunchOut ||
    (halfDayAfternoonReturn ? dateTimeInCambodia(date, WORK_RULES.lunch) : null);
  const afternoonIn = correction.requestedAfternoonIn || existing?.afternoonIn || null;
  const checkOut =
    correction.requestedCheckOut ||
    existing?.endOut ||
    (eventCorrection && !halfDayAfternoonReturn
      ? dateTimeInCambodia(date, WORK_RULES.end)
      : null);
  if (!checkIn) return { error: "Check-in time is required.", status: 409 };

  const checkInTime = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(checkIn);
  const checkOutTime = checkOut
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Phnom_Penh",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(checkOut)
    : "";

  let status: AttendanceStatus;
  if (eventCorrection && halfDayCorrection) {
    status = AttendanceStatus.HALF_DAY;
  } else if (eventCorrection) {
    status = AttendanceStatus.JOINED_EVENT;
  } else if (halfDayCorrection) {
    status = AttendanceStatus.HALF_DAY;
  } else {
    const isLate = getStatusForCheckIn(checkInTime) === "late";
    const isEarly = checkOutTime ? minutesFromTime(checkOutTime) < minutesFromTime(WORK_RULES.end) : false;
    status = isLate ? AttendanceStatus.LATE : isEarly ? AttendanceStatus.EARLY_LEAVE : AttendanceStatus.PRESENT;
  }
  const note = [
    eventCorrection ? "Joined event attendance" : halfDayCorrection ? "Half day correction" : "HR correction",
    correction.reason,
    body.managerComment?.trim(),
  ].filter(Boolean).join(" - ");

  // An approved correction rewrites the four scan timestamps, so the derived
  // session statuses and the 8-hour calculation must be rebuilt from the
  // corrected values — otherwise a corrected day would keep the statuses of the
  // original (wrong) scans. The evaluation is anchored to the corrected day's
  // own clock, not to "now", so a correction for a past date is judged against
  // that date's schedule boundaries.
  const correctedScans = {
    morningIn: checkIn ?? null,
    lunchOut: lunchOut ?? null,
    afternoonIn: afternoonIn ?? null,
    endOut: checkOut ?? null,
  };
  const evaluationAnchor = checkOut ?? checkIn;
  const workSchedule = await getEffectiveWorkSchedule(correction.userId, dayStart);
  const evaluation = evaluateAttendanceRecord(correctedScans, evaluationAnchor, {
    morningCloseMinutes: minutesFromTime(WORK_RULES.lunch),
    lunchCloseMinutes: minutesFromTime(WORK_RULES.lunch),
    afternoonCloseMinutes: minutesFromTime(WORK_RULES.end),
    absentDetectionMinutes: minutesFromTime(WORK_RULES.start),
    lateAfterMinutes: minutesFromTime(WORK_RULES.onTimeUntil),
    workSchedule,
    workDate: dayStart,
  });
  const derived = buildDerivedAttendanceColumns(evaluation, correctedScans);

  if (specialCorrection && existing) {
    await prisma.$executeRaw`
      UPDATE "Attendance"
      SET
        "morningIn" = ${checkIn},
        "lunchOut" = ${lunchOut},
        "afternoonIn" = ${afternoonIn},
        "endOut" = ${checkOut},
        status = ${status}::"AttendanceStatus",
        note = ${note},
        "morningStatus" = ${derived.morningStatus}::"AttendanceSessionStatus",
        "lunchStatus" = ${derived.lunchStatus}::"AttendanceSessionStatus",
        "afternoonStatus" = ${derived.afternoonStatus}::"AttendanceSessionStatus",
        "eveningStatus" = ${derived.eveningStatus}::"AttendanceSessionStatus",
        "totalWorkedMinutes" = ${derived.totalWorkedMinutes},
        "shortHoursMinutes" = ${derived.shortHoursMinutes},
        "isWorkdayComplete" = ${derived.isWorkdayComplete},
        "checkoutSource" = ${derived.checkoutSource}::"CheckoutSource",
        "workSchedule" = ${workSchedule}::"WorkSchedule"
      WHERE id = ${existing.id}
    `;
  } else if (specialCorrection) {
    await prisma.$executeRaw`
      INSERT INTO "Attendance" (
        id,
        "userId",
        "workDate",
        "morningIn",
        "lunchOut",
        "afternoonIn",
        "endOut",
        status,
        note,
        "morningStatus",
        "lunchStatus",
        "afternoonStatus",
        "eveningStatus",
        "totalWorkedMinutes",
        "shortHoursMinutes",
        "isWorkdayComplete",
        "checkoutSource",
        "workSchedule",
        "createdAt"
      )
      VALUES (
        ${crypto.randomUUID()},
        ${correction.userId},
        ${dayStart},
        ${checkIn},
        ${lunchOut},
        ${afternoonIn},
        ${checkOut},
        ${status}::"AttendanceStatus",
        ${note},
        ${derived.morningStatus}::"AttendanceSessionStatus",
        ${derived.lunchStatus}::"AttendanceSessionStatus",
        ${derived.afternoonStatus}::"AttendanceSessionStatus",
        ${derived.eveningStatus}::"AttendanceSessionStatus",
        ${derived.totalWorkedMinutes},
        ${derived.shortHoursMinutes},
        ${derived.isWorkdayComplete},
        ${derived.checkoutSource}::"CheckoutSource",
        ${workSchedule}::"WorkSchedule",
        ${dayStart}
      )
    `;
  } else if (existing) {
    await prisma.attendance.update({
      where: { id: existing.id },
      data: {
        morningIn: checkIn,
        lunchOut,
        afternoonIn,
        endOut: checkOut,
        status,
        note,
        morningStatus: derived.morningStatus,
        lunchStatus: derived.lunchStatus,
        afternoonStatus: derived.afternoonStatus,
        eveningStatus: derived.eveningStatus,
        totalWorkedMinutes: derived.totalWorkedMinutes,
        shortHoursMinutes: derived.shortHoursMinutes,
        isWorkdayComplete: derived.isWorkdayComplete,
        checkoutSource: derived.checkoutSource,
        workSchedule,
      },
    });
  } else {
    await prisma.attendance.create({
      data: {
        userId: correction.userId,
        workDate: dayStart,
        workSchedule,
        morningIn: checkIn,
        lunchOut,
        afternoonIn,
        endOut: checkOut,
        status,
        note,
        morningStatus: derived.morningStatus,
        lunchStatus: derived.lunchStatus,
        afternoonStatus: derived.afternoonStatus,
        eveningStatus: derived.eveningStatus,
        totalWorkedMinutes: derived.totalWorkedMinutes,
        shortHoursMinutes: derived.shortHoursMinutes,
        isWorkdayComplete: derived.isWorkdayComplete,
        checkoutSource: derived.checkoutSource,
        createdAt: dayStart,
      } as any,
    });
  }

  return null;
}