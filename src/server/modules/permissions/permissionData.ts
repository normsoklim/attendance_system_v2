// src/server/modules/permissions/permissionData.ts
import { LeaveStatus, LeaveType as PrismaLeaveType } from "@prisma/client";
import type { LeaveType, PermissionRequest, PermissionStatus } from "@/shared/types";

type DbLeaveRequest = {
  id: string;
  userId: string;
  staffName?: string | null;
  type: PrismaLeaveType;
  days: number;
  startDate: Date;
  endDate: Date;
  returnDate: Date | null;
  reason: string;
  requesterEmail: string | null;
  documentUrl: string | null;
  managerComment: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  readAt: Date | null;
  status: LeaveStatus;
  createdAt: Date;
};

export const VALID_PERMISSION_DAYS = [0.5, 1, 1.5, 2, 3, 4, 5] as const;
export const VALID_LEAVE_TYPES: LeaveType[] = ["annual", "sick", "maternity", "unpaid", "special"];

export function dateOnly(value: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

export function dateInCambodia(date: string) {
  return new Date(`${date}T00:00:00+07:00`);
}

export function addDaysIso(date: string, days: number) {
  const value = dateInCambodia(date);
  value.setDate(value.getDate() + days);
  return dateOnly(value);
}

export function toPrismaLeaveType(type: LeaveType): PrismaLeaveType {
  if (type === "annual") return PrismaLeaveType.ANNUAL;
  if (type === "sick") return PrismaLeaveType.SICK;
  if (type === "maternity") return PrismaLeaveType.MATERNITY;
  if (type === "unpaid") return PrismaLeaveType.UNPAID;
  return PrismaLeaveType.SPECIAL;
}

export function toClientLeaveType(type: PrismaLeaveType): LeaveType {
  if (type === PrismaLeaveType.ANNUAL) return "annual";
  if (type === PrismaLeaveType.SICK) return "sick";
  if (type === PrismaLeaveType.MATERNITY) return "maternity";
  if (type === PrismaLeaveType.UNPAID) return "unpaid";
  return "special";
}

export function toPrismaLeaveStatus(status: PermissionStatus): LeaveStatus {
  if (status === "approved") return LeaveStatus.APPROVED;
  if (status === "rejected") return LeaveStatus.REJECTED;
  return LeaveStatus.PENDING;
}

export function toClientLeaveStatus(status: LeaveStatus): PermissionStatus {
  if (status === LeaveStatus.APPROVED) return "approved";
  if (status === LeaveStatus.REJECTED) return "rejected";
  return "pending";
}

export function publicPermission(item: DbLeaveRequest): PermissionRequest {
  return {
    id: item.id,
    staffId: item.userId,
    staffName: item.staffName || undefined,
    days: item.days,
    fromDate: dateOnly(item.startDate),
    toDate: dateOnly(item.endDate),
    returnDate: item.returnDate ? dateOnly(item.returnDate) : undefined,
    leaveType: toClientLeaveType(item.type),
    reason: item.reason,
    requesterEmail: item.requesterEmail || undefined,
    status: toClientLeaveStatus(item.status),
    createdAt: item.createdAt.toISOString(),
    readAt: item.readAt?.toISOString(),
    documentUrl: item.documentUrl || undefined,
    managerComment: item.managerComment || undefined,
    reviewedBy: item.reviewedBy || undefined,
    reviewedAt: item.reviewedAt?.toISOString(),
  };
}
