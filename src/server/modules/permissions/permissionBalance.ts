// src/server/modules/permissions/permissionBalance.ts
//
// Database loader for the annual permission (leave) balance. The calculation
// rules themselves live in the pure ./leaveBalance module; this file only
// fetches rows and delegates.

import { LeaveStatus } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import {
  countAbsentDays,
  getPublicHolidayKeys,
  type AbsenceCorrectionLike,
  type AbsencePermissionLike,
  type AbsenceRecordLike,
} from "@/server/modules/attendance/utils/attendanceData";
import {
  computeApprovedLeaveDays,
  computePermissionUsage,
  countRejectedRequests,
  toPermissionRole,
  type LeaveDateRange,
  type PermissionUsage,
  type RejectedRequest,
} from "./leaveBalance";

export type PermissionUsageMap = Map<string, PermissionUsage>;

/** Format a Date as the Cambodia-local calendar date (YYYY-MM-DD). */
function formatCambodiaDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

/** Cambodia-local "today" and whether the auto-absent cutoff has passed. */
function cambodiaNow(): { todayStr: string; isPastCutoffToday: boolean } {
  const now = new Date();
  const todayStr = formatCambodiaDate(now);
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Phnom_Penh", hour: "2-digit", hourCycle: "h23",
    }).format(now),
  );
  return { todayStr, isPastCutoffToday: hour >= 13 };
}

/**
 * Load the permission usage for every user for the given calendar year.
 *
 *   approved = unique eligible working days in APPROVED leave (this year)
 *   rejected = 1 per REJECTED request reviewed ≥24h ago with an eligible day
 *   absent   = computeAbsentDates(...) (working days only, join-event excluded)
 *
 * The query window is buffered by a day on each side and leave ranges are
 * matched by overlap, so requests crossing month/year boundaries are handled;
 * the pure functions still filter precisely by the derived Cambodia date.
 */
export async function loadPermissionUsageByYear(
  year: number = new Date().getFullYear(),
  now: Date = new Date(),
): Promise<PermissionUsageMap> {
  const yearStart = new Date(year, 0, 1);
  const yearEnd = new Date(year + 1, 0, 1);
  const bufferStart = new Date(yearStart.getTime() - 24 * 60 * 60 * 1000);
  const bufferEnd = new Date(yearEnd.getTime() + 24 * 60 * 60 * 1000);
  const { todayStr, isPastCutoffToday } = cambodiaNow();
  const period = String(year);
  const holidays = getPublicHolidayKeys(year);

  const [leaves, attendances, corrections, users] = await Promise.all([
    prisma.leaveRequest.findMany({
      // Overlap test: a request counts if its range intersects the year.
      where: { startDate: { lte: bufferEnd }, endDate: { gte: bufferStart } },
      select: { userId: true, status: true, startDate: true, endDate: true, reviewedAt: true },
    }),
    prisma.attendance.findMany({
      // Key the absence window off the attendance work date (the day the record
      // belongs to), not the row insertion time — otherwise a check-in recorded
      // around midnight could be attributed to the wrong day and counted absent.
      where: { workDate: { gte: bufferStart, lt: bufferEnd } },
      select: { userId: true, status: true, workDate: true },
    }),
    prisma.attendanceCorrection.findMany({
      where: { date: { gte: bufferStart, lt: bufferEnd } },
      select: { userId: true, date: true, status: true, reason: true },
    }),
    prisma.user.findMany({
      select: { id: true, createdAt: true, userRoles: { select: { role: { select: { name: true } } } } },
    }),
  ]);

  const approvedByUser = new Map<string, LeaveDateRange[]>();
  const rejectedByUser = new Map<string, RejectedRequest[]>();
  const permissions: AbsencePermissionLike[] = [];

  for (const leave of leaves) {
    const fromDate = formatCambodiaDate(leave.startDate);
    const toDate = formatCambodiaDate(leave.endDate);
    const status = leave.status === LeaveStatus.APPROVED
      ? "approved"
      : leave.status === LeaveStatus.REJECTED
        ? "rejected"
        : "pending";
    permissions.push({ staffId: leave.userId, status, fromDate, toDate });

    if (status === "approved") {
      const list = approvedByUser.get(leave.userId) ?? [];
      list.push({ fromDate, toDate });
      approvedByUser.set(leave.userId, list);
    } else if (status === "rejected") {
      const list = rejectedByUser.get(leave.userId) ?? [];
      list.push({ fromDate, toDate, reviewedAt: leave.reviewedAt });
      rejectedByUser.set(leave.userId, list);
    }
  }

  const records: AbsenceRecordLike[] = attendances.map((record) => ({
    staffId: record.userId,
    date: formatCambodiaDate(record.workDate),
    status: record.status.toLowerCase(),
  }));

  // Rejected join-event / official-work corrections must count as absences.
  const absenceCorrections: AbsenceCorrectionLike[] = corrections.map((correction) => ({
    staffId: correction.userId,
    date: formatCambodiaDate(correction.date),
    status: correction.status.toLowerCase(),
    reason: correction.reason,
  }));

  const usage: PermissionUsageMap = new Map();
  for (const user of users) {
    const role = toPermissionRole(user.userRoles[0]?.role?.name ?? null);
    const approved = computeApprovedLeaveDays(approvedByUser.get(user.id) ?? [], year, holidays);
    const rejected = countRejectedRequests(rejectedByUser.get(user.id) ?? [], year, holidays, now);
    const absent = countAbsentDays({
      staffId: user.id,
      joinDate: user.createdAt.toISOString().slice(0, 10),
      records,
      permissions,
      corrections: absenceCorrections,
      period,
      todayStr,
      isPastCutoffToday,
      holidays,
    });
    usage.set(user.id, computePermissionUsage({ role, approved, rejected, absent }));
  }

  return usage;
}