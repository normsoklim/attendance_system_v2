// src/server/modules/attendance-corrections/correctionData.ts
import { prisma } from "@/server/database/prisma";
import type { AttendanceCorrectionRequest, CorrectionStatus } from "@/shared/types";

type CorrectionRow = {
  id: string;
  userId: string;
  staffName: string | null;
  date: Date;
  requestedCheckIn: Date | null;
  requestedLunchOut: Date | null;
  requestedAfternoonIn: Date | null;
  requestedCheckOut: Date | null;
  returnTime: string | null;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  managerComment: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
};

export function dateTimeInCambodia(date: string, time = "00:00") {
  return new Date(`${date}T${time}:00+07:00`);
}

function dateInCambodia(value: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function timeInCambodia(value: Date | null) {
  if (!value) return undefined;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(value);
}

export function publicCorrection(row: CorrectionRow): AttendanceCorrectionRequest {
  return {
    id: row.id,
    staffId: row.userId,
    staffName: row.staffName || undefined,
    date: dateInCambodia(row.date),
    requestedCheckIn: timeInCambodia(row.requestedCheckIn),
    requestedLunchOut: timeInCambodia(row.requestedLunchOut),
    requestedAfternoonIn: timeInCambodia(row.requestedAfternoonIn),
    requestedCheckOut: timeInCambodia(row.requestedCheckOut),
    returnTime: row.returnTime || undefined,
    reason: row.reason,
    status: row.status.toLowerCase() as CorrectionStatus,
    managerComment: row.managerComment || undefined,
    reviewedBy: row.reviewedBy || undefined,
    reviewedAt: row.reviewedAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listCorrections() {
  try {
    const rows = await prisma.$queryRaw<CorrectionRow[]>`
      SELECT
        c.id,
        c."userId",
        COALESCE(p.name, u.name) AS "staffName",
        c.date,
        c."requestedCheckIn",
        c."requestedLunchOut",
        c."requestedAfternoonIn",
        c."requestedCheckOut",
        c."returnTime",
        c.reason,
        c.status,
        c."managerComment",
        c."reviewedBy",
        c."reviewedAt",
        c."createdAt"
      FROM "AttendanceCorrection" c
      JOIN "User" u ON u.id = c."userId"
      LEFT JOIN "Profile" p ON p."userId" = c."userId"
      ORDER BY c."createdAt" DESC
    `;
    return rows.map(publicCorrection);
  } catch (error) {
    console.warn("[corrections] Could not load correction requests:", error);
    return [];
  }
}
