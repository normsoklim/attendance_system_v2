import "server-only";

import { prisma } from "@/server/database/prisma";
import { RoleName } from "@prisma/client";
import type { StaffMember, UserRole } from "@/shared/types";

function getUserRoleName(
  user: { userRoles: { role: { name: RoleName } }[] } | null
): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

function normalizeEmployeeType(value?: string | null): "regular" | "probation" | "intern" {
  return value === "intern" || value === "probation" || value === "regular" ? value : "regular";
}

function normalizeWorkSchedule(
  value?: string | null
): "NORMAL" | "AFTERNOON_SHIFT" | "EARLY" | "MORNING_SHIFT" {
  return value === "MORNING_SHIFT" ||
    value === "AFTERNOON_SHIFT" ||
    value === "EARLY" ||
    value === "NORMAL"
    ? value
    : "NORMAL";
}

const EMPLOYMENT_STATUSES = ["active", "on_leave", "suspended", "resigned", "terminated", "retired"] as const;
function normalizeEmploymentStatus(value?: string | null): "active" | "on_leave" | "suspended" | "resigned" | "terminated" | "retired" {
  return EMPLOYMENT_STATUSES.includes(value as (typeof EMPLOYMENT_STATUSES)[number])
    ? (value as (typeof EMPLOYMENT_STATUSES)[number])
    : "active";
}

function mapAppRole(userRoleName: RoleName | null): UserRole {
  switch (userRoleName) {
    case RoleName.ADMIN:
      return "boss";
    case RoleName.HR:
      return "hr";
    case RoleName.BOSS:
      return "boss";
    case RoleName.INTERNSHIP:
      return "intern";
    case RoleName.SUPER_ADMIN:
      return "super_admin";
    case RoleName.STAFF:
      return "staff";
    default:
      return "not_yet_role";
  }
}

function mapRoleLabel(
  userRoleName: RoleName | null,
  employeeType: "regular" | "probation" | "intern"
): string {
  if (userRoleName === RoleName.BOSS) return "Boss";
  if (userRoleName === RoleName.ADMIN) return "Boss";
  if (userRoleName === RoleName.HR) return "Admin";
  if (userRoleName === RoleName.SUPER_ADMIN) return "Super Admin";
  if (userRoleName === RoleName.INTERNSHIP) return "Internship";
  if (userRoleName === RoleName.STAFF) return "Staff";
  return "NOT YET ROLE";
}

export async function getStaffData(): Promise<StaffMember[]> {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      phone: true,
      createdAt: true,
      status: true,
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
  });

  return users.map((user) => {
    const savedProfile = user.profile;
    const userRoleName = getUserRoleName(user);
    const employeeType = normalizeEmployeeType(savedProfile?.employeeType);
    const employmentStatus = normalizeEmploymentStatus(user.status);
    const appRole = mapAppRole(userRoleName);

    return {
      id: user.id,
      name: savedProfile?.name || user.name,
      appRole,
      role: mapRoleLabel(userRoleName, employeeType) || savedProfile?.position || "Staff",
      department: user.department?.name || "General",
      cardId: user.id.slice(-8).toUpperCase(),
      employeeType,
      workSchedule: normalizeWorkSchedule(savedProfile?.workSchedule),
      employmentStatus,
      joinDate: user.createdAt.toISOString().slice(0, 10),
      photoUrl: savedProfile?.photoUrl || undefined,
      email: savedProfile?.email || undefined,
      phone: savedProfile?.phone || user.phone || undefined,
      gender: savedProfile?.gender || undefined,
      dateOfBirth: savedProfile?.dateOfBirth || undefined,
      address: savedProfile?.address || undefined,
    };
  });
}
