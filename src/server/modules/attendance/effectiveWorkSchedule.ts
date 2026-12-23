// src/server/modules/attendance/effectiveWorkSchedule.ts
// Resolve the work schedule that applies to an employee on a specific day.
//
// Priority:
//   1. An APPROVED WorkScheduleRequest for that day (a one-off schedule change
//      approved by an administrator).
//   2. A non-NORMAL workSchedule stored on an existing Attendance record for
//      that day (the schedule frozen when the day's first scan was recorded).
//   3. The default workSchedule stored on the employee's Profile (e.g. an
//      intern's half-day morning/afternoon schedule).
//   4. NORMAL (the company default).
//
// Attendance.workSchedule defaults to NORMAL, so it only overrides the profile
// default when it carries a specific shift; otherwise an intern's profile
// schedule would be ignored on every day a NORMAL record was auto-created.

import { WorkSchedule } from "@prisma/client";
import { prisma } from "@/server/database/prisma";

export function resolveEffectiveWorkSchedule(input: {
  approvedRequest?: WorkSchedule | null;
  attendanceSchedule?: WorkSchedule | null;
  profileSchedule?: WorkSchedule | null;
}): WorkSchedule {
  if (input.approvedRequest) return input.approvedRequest;
  if (
    input.attendanceSchedule &&
    input.attendanceSchedule !== WorkSchedule.NORMAL
  ) {
    return input.attendanceSchedule;
  }
  if (input.profileSchedule) return input.profileSchedule;
  return WorkSchedule.NORMAL;
}

export async function getEffectiveWorkSchedule(
  employeeId: string,
  workDate: Date
): Promise<WorkSchedule> {
  const [approvedRequest, attendance, profile] = await Promise.all([
    prisma.workScheduleRequest.findFirst({
      where: {
        userId: employeeId,
        workDate,
        status: "APPROVED",
      },
      orderBy: { reviewedAt: "desc" },
    }),
    prisma.attendance.findUnique({
      where: { userId_workDate: { userId: employeeId, workDate } },
      select: { workSchedule: true },
    }),
    prisma.profile.findUnique({
      where: { userId: employeeId },
      select: { workSchedule: true },
    }),
  ]);

  return resolveEffectiveWorkSchedule({
    approvedRequest: approvedRequest?.schedule,
    attendanceSchedule: attendance?.workSchedule,
    profileSchedule: profile?.workSchedule,
  });
}
