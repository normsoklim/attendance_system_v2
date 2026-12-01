// src/app/api/v1/super-admin/roles/route.ts
// Superadmin role assignment API - allows SUPER_ADMIN to assign any role to any user

import { NextRequest, NextResponse } from "next/server";
import { Prisma, RoleName } from "@prisma/client";
import bcrypt from "bcryptjs";
import { prisma } from "@/server/database/prisma";
import { prismaRoleToClient, clientRoleToPrisma, canManageRole, creatableRoles, getRoleLabel } from "@/server/security/rbac";
import type { UserRole } from "@/shared/types";
import { validateFullName, validateEmail, validatePhone, validatePassword, cleanPhone } from "@/shared/validators";

export const dynamic = "force-dynamic";

// Roles a Super Admin is allowed to delete. Higher-privilege roles (Boss, HR,
// Super Admin) must never be removed through this page.
const DELETABLE_CLIENT_ROLES: UserRole[] = ["staff", "intern", "not_yet_role"];

// Roles allowed to open the User Management page. Actual reach is further
// constrained per request by canManageRole / creatableRoles (hierarchy based).
const MANAGEABLE_ACTOR_ROLES: UserRole[] = ["super_admin", "boss", "admin"];

function getUserRoleName(user: { userRoles: { role: { name: RoleName } }[] } | null): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

/**
 * GET /api/v1/super-admin/roles
 * List all users with their current roles (superadmin only)
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const actorId = searchParams.get("actorId");

  if (!actorId) {
    return NextResponse.json({ error: "actorId is required" }, { status: 400 });
  }

  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    include: { userRoles: { include: { role: true } } },
  });

  const actorRoleName = getUserRoleName(actor);
  const actorClientRole = actorRoleName ? prismaRoleToClient(actorRoleName) : null;

  if (!actor || !actorClientRole || !MANAGEABLE_ACTOR_ROLES.includes(actorClientRole)) {
    return NextResponse.json({ error: "You do not have permission to manage users." }, { status: 403 });
  }

  // Users without a UserRole assignment are shown as NOT_YET_ROLE. Make sure
  // the fallback role exists in the Role table before loading it.
  const notYetRole = await prisma.role.upsert({
    where: { name: RoleName.NOT_YET_ROLE },
    update: {},
    create: {
      id: crypto.randomUUID(),
      name: RoleName.NOT_YET_ROLE,
      description: "User has not been assigned a role yet",
    } as Prisma.RoleUncheckedCreateInput,
  });

  const [users, roleRecords] = await Promise.all([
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
            position: true,
            photoUrl: true,
          },
        },
        userRoles: { include: { role: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.role.findMany({ orderBy: { name: "asc" } }),
  ]);

  const userList = users.map((user) => {
    const roleName = getUserRoleName(user) ?? notYetRole.name;
    const clientRole = prismaRoleToClient(roleName);
    return {
      id: user.id,
      name: user.profile?.name || user.name,
      email: user.profile?.email || undefined,
      phone: user.profile?.phone || user.phone || undefined,
      role: clientRole,
      roleLabel: getRoleLabel(clientRole),
      position: user.profile?.position || "",
      department: user.department?.name || "General",
      photoUrl: user.profile?.photoUrl || undefined,
      createdAt: user.createdAt.toISOString(),
    };
  });

  // Expose the Role table values so the client uses the same labels,
  // including NOT_YET_ROLE, as the database.
  const roles = Array.from(
    new Map(
      roleRecords.map((roleRecord) => {
        const value = prismaRoleToClient(roleRecord.name);
        return [
          value,
          {
            name: roleRecord.name,
            value,
            label: getRoleLabel(value),
            description: roleRecord.description,
          },
        ] as const;
      })
    ).values()
  );

  return NextResponse.json({ users: userList, roles });
}

/**
 * PATCH /api/v1/super-admin/roles
 * Assign a role to a user (superadmin only)
 * Body: { actorId, targetUserId, role }
 */
export async function PATCH(request: NextRequest) {
  const body = (await request.json()) as {
    actorId?: string;
    targetUserId?: string;
    role?: UserRole;
  };

  if (!body.actorId || !body.targetUserId || !body.role) {
    return NextResponse.json({ error: "Missing required fields: actorId, targetUserId, role" }, { status: 400 });
  }

  const validRoles: UserRole[] = ["super_admin", "admin", "boss", "hr", "staff", "intern", "not_yet_role"];
  if (!validRoles.includes(body.role)) {
    return NextResponse.json({ error: `Invalid role. Must be one of: ${validRoles.join(", ")}` }, { status: 400 });
  }

  const [actor, target] = await Promise.all([
    prisma.user.findUnique({
      where: { id: body.actorId },
      include: { userRoles: { include: { role: true } } },
    }),
    prisma.user.findUnique({
      where: { id: body.targetUserId },
      include: { profile: true, userRoles: { include: { role: true } } },
    }),
  ]);

  const actorRoleName = getUserRoleName(actor);
  const actorClientRole = actorRoleName ? prismaRoleToClient(actorRoleName) : null;

  if (!actor || !actorClientRole || !MANAGEABLE_ACTOR_ROLES.includes(actorClientRole)) {
    return NextResponse.json({ error: "You do not have permission to assign roles." }, { status: 403 });
  }

  if (!target) {
    return NextResponse.json({ error: "Target user not found." }, { status: 404 });
  }

  const targetRoleName = getUserRoleName(target);
  const targetClientRole = targetRoleName ? prismaRoleToClient(targetRoleName) : "not_yet_role";

  // A superadmin cannot demote themselves
  if (body.actorId === body.targetUserId && body.role !== "super_admin") {
    return NextResponse.json({ error: "Super Admin cannot remove their own Super Admin role." }, { status: 403 });
  }

  // Check if the actor can manage the target's role
  if (!canManageRole(actorClientRole, targetClientRole)) {
    return NextResponse.json({ error: "Cannot manage this user's role." }, { status: 403 });
  }

  // Ensure the target role is creatable by the actor
  const allowed = creatableRoles(actorClientRole);
  if (!allowed.includes(body.role)) {
    return NextResponse.json({ error: `Super Admin cannot assign the role "${getRoleLabel(body.role)}".` }, { status: 403 });
  }

  const nextRoleName = clientRoleToPrisma(body.role);

  // Ensure the role exists in the Role table
  const role = await prisma.role.upsert({
    where: { name: nextRoleName },
    update: {},
    create: {
      id: crypto.randomUUID(),
      name: nextRoleName,
      description: `Role for ${nextRoleName}`,
    } as Prisma.RoleUncheckedCreateInput,
  });

  // Update or create the UserRole assignment
  await prisma.userRole.upsert({
    where: {
      userId_roleId: { userId: target.id, roleId: role.id },
    },
    update: {},
    create: {
      userId: target.id,
      roleId: role.id,
      assignedBy: body.actorId,
    },
  });

  // Remove other role assignments (single role per user)
  await prisma.userRole.deleteMany({
    where: {
      userId: target.id,
      roleId: { not: role.id },
    },
  });

  // Keep profile.employeeType / position in sync with the intern role.
  // The role is the source of truth for intern status; never clobber "probation".
  const profileSync: { employeeType?: string; position?: string } = {};
  if (body.role === "intern") {
    profileSync.employeeType = "intern";
    profileSync.position = "Internship";
  } else if (target.profile?.employeeType === "intern") {
    profileSync.employeeType = "regular";
    if (!target.profile.position || target.profile.position === "Internship") {
      profileSync.position = "Staff";
    }
  }
  if (Object.keys(profileSync).length > 0) {
    await prisma.profile.updateMany({
      where: { userId: target.id },
      data: profileSync,
    });
  }

  const updated = await prisma.user.findUnique({
    where: { id: target.id },
    include: { profile: true, userRoles: { include: { role: true } } },
  });

  const updatedRoleName = getUserRoleName(updated);
  const updatedClientRole = updatedRoleName ? prismaRoleToClient(updatedRoleName) : "not_yet_role";

  return NextResponse.json({
    user: {
      id: updated!.id,
      name: updated!.profile?.name || updated!.name,
      email: updated!.profile?.email || undefined,
      role: updatedClientRole,
      roleLabel: getRoleLabel(updatedClientRole),
      position: updated!.profile?.position || "",
    },
    message: `${updated!.profile?.name || updated!.name} is now ${getRoleLabel(updatedClientRole)}.`,
  });
}

/**
 * POST /api/v1/super-admin/roles
 * Create a new user account with an assigned role (superadmin only)
 * Body: { actorId, name, email?, phone?, password, role }
 */
export async function POST(request: NextRequest) {
  let body: {
    actorId?: string;
    name?: string;
    email?: string;
    phone?: string;
    password?: string;
    role?: UserRole;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const actorId = body.actorId?.trim();
  const name = body.name?.trim() ?? "";
  const email = body.email?.trim() || null;
  const phoneRaw = body.phone?.trim() || null;
  const password = body.password ?? "";
  const role = body.role ?? "staff";

  if (!actorId) {
    return NextResponse.json({ error: "actorId is required" }, { status: 400 });
  }
  if (!name) {
    return NextResponse.json({ error: "Full name is required." }, { status: 400 });
  }

  // Only a Super Admin may create accounts.
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    include: { userRoles: { include: { role: true } } },
  });
  const actorRoleName = getUserRoleName(actor);
  const actorClientRole = actorRoleName ? prismaRoleToClient(actorRoleName) : null;
  if (!actor || !actorClientRole || !MANAGEABLE_ACTOR_ROLES.includes(actorClientRole)) {
    return NextResponse.json({ error: "You do not have permission to create users." }, { status: 403 });
  }

  // Field validation (email / phone are optional but validated when provided).
  const nameResult = validateFullName(name);
  if (!nameResult.valid) {
    return NextResponse.json({ error: nameResult.error }, { status: 400 });
  }
  if (email) {
    const emailResult = validateEmail(email);
    if (!emailResult.valid) {
      return NextResponse.json({ error: emailResult.error }, { status: 400 });
    }
  }
  const phone = phoneRaw ? cleanPhone(phoneRaw) : null;
  if (phoneRaw) {
    const phoneResult = validatePhone(phoneRaw);
    if (!phoneResult.valid) {
      return NextResponse.json({ error: phoneResult.error }, { status: 400 });
    }
  }
  const passwordResult = validatePassword(password);
  if (!passwordResult.valid) {
    return NextResponse.json({ error: passwordResult.error }, { status: 400 });
  }

  const validRoles: UserRole[] = ["super_admin", "admin", "boss", "hr", "staff", "intern", "not_yet_role"];
  if (!validRoles.includes(role)) {
    return NextResponse.json({ error: `Invalid role. Must be one of: ${validRoles.join(", ")}` }, { status: 400 });
  }
  if (!creatableRoles(actorClientRole).includes(role)) {
    return NextResponse.json({ error: `Super Admin cannot create the role "${getRoleLabel(role)}".` }, { status: 403 });
  }

  // Reject duplicates on the unique columns.
  if (email) {
    const existingEmail = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existingEmail) {
      return NextResponse.json({ error: "A user with this email already exists." }, { status: 409 });
    }
  }
  if (phone) {
    const existingPhone = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
    if (existingPhone) {
      return NextResponse.json({ error: "A user with this phone number already exists." }, { status: 409 });
    }
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  const nextRoleName = clientRoleToPrisma(role);
  const isIntern = role === "intern";

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name,
        email,
        phone,
        password: hashedPassword,
      } as Prisma.UserUncheckedCreateInput,
    });

    const roleRecord = await tx.role.upsert({
      where: { name: nextRoleName },
      update: {},
      create: {
        id: crypto.randomUUID(),
        name: nextRoleName,
        description: `Role for ${nextRoleName}`,
      } as Prisma.RoleUncheckedCreateInput,
    });

    await tx.userRole.create({
      data: { userId: user.id, roleId: roleRecord.id, assignedBy: actorId },
    });

    const profile = await tx.profile.create({
      data: {
        userId: user.id,
        name,
        email,
        phone,
        position: isIntern ? "Internship" : "Staff",
        employeeType: isIntern ? "intern" : "regular",
      },
    });

    return { user, profile };
  });

  return NextResponse.json(
    {
      user: {
        id: created.user.id,
        name: created.profile.name || created.user.name,
        email: created.profile.email || undefined,
        phone: created.profile.phone || created.user.phone || undefined,
        role,
        roleLabel: getRoleLabel(role),
        position: created.profile.position || "",
        department: "General",
        createdAt: created.user.createdAt.toISOString(),
      },
      message: `${created.profile.name || created.user.name} has been created as ${getRoleLabel(role)}.`,
    },
    { status: 201 }
  );
}

/**
 * DELETE /api/v1/super-admin/roles?actorId=xxx&targetUserId=yyy
 * Delete a user (superadmin only). Only Staff, Intern and Not-yet-role users
 * can be deleted; higher roles and the actor's own account are protected.
 */
export async function DELETE(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const actorId = searchParams.get("actorId");
  const targetUserId = searchParams.get("targetUserId");

  if (!actorId || !targetUserId) {
    return NextResponse.json({ error: "actorId and targetUserId are required" }, { status: 400 });
  }
  if (actorId === targetUserId) {
    return NextResponse.json({ error: "You cannot delete your own account." }, { status: 403 });
  }

  const [actor, target] = await Promise.all([
    prisma.user.findUnique({
      where: { id: actorId },
      include: { userRoles: { include: { role: true } } },
    }),
    prisma.user.findUnique({
      where: { id: targetUserId },
      include: { profile: true, userRoles: { include: { role: true } } },
    }),
  ]);

  const actorRoleName = getUserRoleName(actor);
  const actorClientRole = actorRoleName ? prismaRoleToClient(actorRoleName) : null;
  if (!actor || !actorClientRole || !MANAGEABLE_ACTOR_ROLES.includes(actorClientRole)) {
    return NextResponse.json({ error: "You do not have permission to delete users." }, { status: 403 });
  }

  if (!target) {
    return NextResponse.json({ error: "Target user not found." }, { status: 404 });
  }

  const targetRoleName = getUserRoleName(target);
  const targetClientRole = targetRoleName ? prismaRoleToClient(targetRoleName) : "not_yet_role";
  if (!canManageRole(actorClientRole, targetClientRole)) {
    return NextResponse.json({ error: "Cannot manage this user's role." }, { status: 403 });
  }
  if (!DELETABLE_CLIENT_ROLES.includes(targetClientRole)) {
    return NextResponse.json(
      { error: `Only ${DELETABLE_CLIENT_ROLES.map(getRoleLabel).join(", ")} users can be deleted.` },
      { status: 403 }
    );
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Remove attendance children first (they restrict deletion of Attendance).
      const attendances = await tx.attendance.findMany({
        where: { userId: targetUserId },
        select: { id: true },
      });
      const attendanceIds = attendances.map((a) => a.id);
      if (attendanceIds.length > 0) {
        await tx.attendanceAuditLog.deleteMany({ where: { attendanceId: { in: attendanceIds } } });
        await tx.attendanceEvent.deleteMany({ where: { attendanceId: { in: attendanceIds } } });
      }
      await tx.attendance.deleteMany({ where: { userId: targetUserId } });
      await tx.leaveRequest.deleteMany({ where: { userId: targetUserId } });
      await tx.attendanceCorrection.deleteMany({ where: { userId: targetUserId } });
      await tx.attendanceException.deleteMany({ where: { userId: targetUserId } });
      await tx.workScheduleRequest.deleteMany({ where: { userId: targetUserId } });
      // Profile, UserRole, face and password-reset rows cascade on user delete,
      // but remove them explicitly to keep the transaction self-contained.
      await tx.profile.deleteMany({ where: { userId: targetUserId } });
      await tx.userRole.deleteMany({ where: { userId: targetUserId } });
      await tx.user.delete({ where: { id: targetUserId } });
    });
  } catch (error) {
    console.error("[super-admin/roles] Deletion error:", error);
    return NextResponse.json({ error: "Failed to delete user." }, { status: 500 });
  }

  const deletedName = target.profile?.name || target.name;
  return NextResponse.json({ success: true, deleted: deletedName, message: `${deletedName} has been deleted.` });
}
