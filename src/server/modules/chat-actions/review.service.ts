// src/server/modules/chat-actions/review.service.ts
//
// Shared approve / reject logic for chat channels (Telegram + Microsoft Teams).
// Both webhooks call these functions so a decision made from either channel
// updates the database identically and cannot diverge.

import { prisma } from "@/server/database/prisma";
import { applyCorrection } from "@/server/modules/attendance-corrections/applyCorrection";
import {
  dateOnly,
  toClientLeaveType,
  toPrismaLeaveStatus,
} from "@/server/modules/permissions/permissionData";
import type { LeaveType } from "@/shared/types";

export type ChatReviewAction = "approve" | "reject";

export type ReviewResult<T> =
  | { ok: true; card: T }
  | { ok: false; error: string };

export type PermissionReviewCard = {
  id: string;
  staffName: string;
  leaveType: LeaveType;
  days: number;
  fromDate: string;
  toDate: string;
  returnDate?: string;
  reason: string;
  status: "approved" | "rejected";
  reviewedBy: string;
  managerComment?: string;
};

export type CorrectionReviewCard = {
  id: string;
  staffName: string;
  date: string;
  requestedCheckIn?: string;
  requestedLunchOut?: string;
  requestedAfternoonIn?: string;
  requestedCheckOut?: string;
  reason: string;
  status: "approved" | "rejected";
  reviewedBy: string;
  managerComment?: string;
};

const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Phnom_Penh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const timeFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Phnom_Penh",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Approve / reject a leave request. A request can only be reviewed while it is
 * still PENDING, so a repeated or racing tap cannot overwrite a decision.
 */
export async function reviewPermissionRequest(params: {
  id: string;
  action: ChatReviewAction;
  actorName: string;
  managerComment?: string;
}): Promise<ReviewResult<PermissionReviewCard>> {
  const existing = await prisma.leaveRequest.findUnique({
    where: { id: params.id },
  });
  if (!existing) return { ok: false, error: "Request not found." };
  if (existing.status !== "PENDING") {
    return { ok: false, error: "This request was already reviewed." };
  }

  const status = params.action === "approve" ? "approved" : "rejected";
  const comment = params.managerComment?.trim() || null;
  const reviewedAt = new Date();

  // Only the first decision wins. The status guard makes a second tap (or a
  // racing web/chat decision) a no-op instead of overwriting the first one.
  const updated = await prisma.leaveRequest.updateMany({
    where: { id: params.id, status: "PENDING" },
    data: {
      status: toPrismaLeaveStatus(status),
      managerComment: comment,
      reviewedBy: params.actorName,
      reviewedAt,
      readAt: existing.readAt || reviewedAt,
    },
  });
  if (updated.count === 0) {
    return { ok: false, error: "This request was already reviewed." };
  }

  const reviewed = await prisma.leaveRequest.findUnique({
    where: { id: params.id },
    include: { user: { include: { profile: true } } },
  });
  if (!reviewed) return { ok: false, error: "Request not found." };

  return {
    ok: true,
    card: {
      id: reviewed.id,
      staffName: reviewed.user.profile?.name || reviewed.user.name,
      leaveType: toClientLeaveType(reviewed.type),
      days: reviewed.days,
      fromDate: dateOnly(reviewed.startDate),
      toDate: dateOnly(reviewed.endDate),
      returnDate: reviewed.returnDate ? dateOnly(reviewed.returnDate) : undefined,
      reason: reviewed.reason,
      status,
      reviewedBy: params.actorName,
      managerComment: comment || undefined,
    },
  };
}

/**
 * Approve / reject an attendance correction. Approval first applies the
 * requested times to the Attendance table; the correction row is only marked
 * APPROVED when that succeeds.
 */
export async function reviewAttendanceCorrection(params: {
  id: string;
  action: ChatReviewAction;
  actorName: string;
  managerComment?: string;
}): Promise<ReviewResult<CorrectionReviewCard>> {
  const existing = await prisma.$queryRaw<Array<{ status: string }>>`
    SELECT status FROM "AttendanceCorrection" WHERE id = ${params.id} LIMIT 1
  `;
  if (!existing[0]) return { ok: false, error: "Request not found." };
  if (existing[0].status !== "PENDING") {
    return { ok: false, error: "This request was already reviewed." };
  }

  const status = params.action === "approve" ? "approved" : "rejected";
  const comment = params.managerComment?.trim() || null;

  if (status === "approved") {
    const applied = await applyCorrection({
      id: params.id,
      actorName: params.actorName,
      managerComment: comment || undefined,
    });
    if (applied) return { ok: false, error: applied.error };
  }

  await prisma.$executeRaw`
    UPDATE "AttendanceCorrection"
    SET
      status = ${status.toUpperCase()}::"CorrectionStatus",
      "managerComment" = ${comment},
      "reviewedBy" = ${params.actorName},
      "reviewedAt" = NOW(),
      "updatedAt" = NOW()
    WHERE id = ${params.id}
  `;

  const rows = await prisma.$queryRaw<Array<{
    date: Date;
    requestedCheckIn: Date | null;
    requestedLunchOut: Date | null;
    requestedAfternoonIn: Date | null;
    requestedCheckOut: Date | null;
    reason: string;
    staffName: string | null;
    userName: string | null;
  }>>`
    SELECT c.date, c."requestedCheckIn", c."requestedLunchOut", c."requestedAfternoonIn", c."requestedCheckOut", c.reason,
           p.name AS "staffName", u.name AS "userName"
    FROM "AttendanceCorrection" c
    JOIN "User" u ON u.id = c."userId"
    LEFT JOIN "Profile" p ON p."userId" = c."userId"
    WHERE c.id = ${params.id}
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) {
    return { ok: false, error: "Correction request could not be reloaded." };
  }

  return {
    ok: true,
    card: {
      id: params.id,
      staffName: row.staffName || row.userName || "Staff",
      date: dateFmt.format(row.date),
      requestedCheckIn: row.requestedCheckIn
        ? timeFmt.format(row.requestedCheckIn)
        : undefined,
      requestedLunchOut: row.requestedLunchOut
        ? timeFmt.format(row.requestedLunchOut)
        : undefined,
      requestedAfternoonIn: row.requestedAfternoonIn
        ? timeFmt.format(row.requestedAfternoonIn)
        : undefined,
      requestedCheckOut: row.requestedCheckOut
        ? timeFmt.format(row.requestedCheckOut)
        : undefined,
      reason: row.reason,
      status,
      reviewedBy: params.actorName,
      managerComment: comment || undefined,
    },
  };
}
