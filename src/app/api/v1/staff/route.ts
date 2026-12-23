// src/app/api/v1/staff/route.ts

import { NextRequest, NextResponse } from "next/server";
import { RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { loadPermissionUsageByYear } from "@/server/modules/permissions/permissionBalance";
import type { StaffMember } from "@/shared/types";
import { staffQuerySchema, validateOrRespond, queryToObject } from "@/shared/validators";

export const dynamic = "force-dynamic";

function getUserRoleName(user: { userRoles: { role: { name: RoleName } }[] } | null): RoleName | null {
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

function mapAppRole(userRoleName: RoleName | null): "staff" | "boss" | "hr" | "intern" | "super_admin" | "not_yet_role" {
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

function mapRoleLabel(userRoleName: RoleName | null, employeeType: "regular" | "probation" | "intern"): string {
  if (userRoleName === RoleName.BOSS) return "Boss";
  if (userRoleName === RoleName.ADMIN) return "Boss";
  if (userRoleName === RoleName.HR) return "Admin";
  if (userRoleName === RoleName.SUPER_ADMIN) return "Super Admin";
  if (userRoleName === RoleName.INTERNSHIP) return "Internship";
  if (employeeType === "intern") return "Internship";
  if (userRoleName === RoleName.STAFF) return "Staff";
  return "NOT YET ROLE";
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);

  // Validate the optional `role` filter against the allow-list.
  const query = validateOrRespond(staffQuerySchema, queryToObject(searchParams));
  if (query.kind === "error") return query.response;
  const role = query.data.role; // optional filter: staff | hr | boss | intern | super_admin | not_yet_role

  // Approved leave days per user for the current year (drives the permission
  // allowance shown on the staff cards). Sourced from the shared permission
  // balance module (approved + rejected-after-24h + absent, exempt roles = 0).
  const usageByUser = await loadPermissionUsageByYear();

  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      phone: true,
      createdAt: true,
      departmentId: true,
      status: true,
      telegramId: true,
      telegramChatId: true,
      telegramRemindersEnabled: true,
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
          startDate: true,
          endDate: true,
        },
      },
      userRoles: { include: { role: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  const staff: StaffMember[] = users
    .map((user) => {
      const savedProfile = user.profile;
      const userRoleName = getUserRoleName(user);
      const employeeType = normalizeEmployeeType(savedProfile?.employeeType);
      const employmentStatus = normalizeEmploymentStatus(user.status);
      const appRole = mapAppRole(userRoleName);

      if (role && appRole !== role) return null;

      // Telegram is "connected" when reminders are enabled and a private chat id
      // (or legacy numeric id) is present — the same rule the reminder flow uses.
      const telegramConnected =
        user.telegramRemindersEnabled && Boolean(user.telegramChatId || user.telegramId);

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
        permissionUsedDays: usageByUser.get(user.id)?.used ?? 0,
        permissionBreakdown: usageByUser.get(user.id)?.breakdown,
        permissionExempt: usageByUser.get(user.id)?.exempt ?? false,
        joinDate: user.createdAt.toISOString().slice(0, 10),
        startDate: savedProfile?.startDate || undefined,
        endDate: savedProfile?.endDate || undefined,
        departmentId: user.departmentId,
        photoUrl: savedProfile?.photoUrl || undefined,
        email: savedProfile?.email || undefined,
        phone: savedProfile?.phone || user.phone || undefined,
        gender: savedProfile?.gender || undefined,
        dateOfBirth: savedProfile?.dateOfBirth || undefined,
        address: savedProfile?.address || undefined,
        telegramConnected,
      };
    })
    .filter(Boolean) as StaffMember[];

  return NextResponse.json({ staff, total: staff.length });
}
