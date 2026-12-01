// src/app/api/v1/admin/roles/route.ts

import { Prisma, RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";

export const dynamic = "force-dynamic";

function clientRole(role: RoleName) {
  if (role === RoleName.ADMIN) return "boss";
  if (role === RoleName.HR) return "hr";
  if (role === RoleName.NOT_YET_ROLE) return "not_yet_role";
  return "staff";
}

function getUserRoleName(user: { userRoles: { role: { name: RoleName } }[] } | null): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

export async function PATCH(request: Request) {
  const body = (await request.json()) as {
    actorId?: string;
    targetUserId?: string;
    role?: "hr" | "staff";
  };

  if (!body.actorId || !body.targetUserId || !body.role) {
    return Response.json({ message: "Missing required fields." }, { status: 400 });
  }

  if (body.role !== "hr" && body.role !== "staff") {
    return Response.json({ message: "Role must be Admin or Staff." }, { status: 400 });
  }

  const [actor, target] = await Promise.all([
    prisma.user.findUnique({ where: { id: body.actorId }, include: { userRoles: { include: { role: true } } } }),
    prisma.user.findUnique({ where: { id: body.targetUserId }, include: { profile: true, userRoles: { include: { role: true } } } }),
  ]);

  const actorRoleName = getUserRoleName(actor);
  if (!actor || (actorRoleName !== RoleName.ADMIN && actorRoleName !== RoleName.SUPER_ADMIN)) {
    return Response.json({ message: "Only Boss or Super Admin can manage admins." }, { status: 403 });
  }

  if (!target) {
    return Response.json({ message: "Staff not found." }, { status: 404 });
  }

  const targetRoleName = getUserRoleName(target);
  if (targetRoleName === RoleName.ADMIN) {
    return Response.json({ message: "Boss role cannot be changed here." }, { status: 403 });
  }

  const nextRole = body.role === "hr" ? RoleName.HR : RoleName.STAFF;
  const demotingAdminPosition = body.role === "staff" && (target.profile?.position === "Admin" || target.profile?.position === "HR / Admin");

  // Ensure the role exists
  const role = await prisma.role.upsert({
    where: { name: nextRole },
    update: {},
    create: { name: nextRole, description: `Role for ${nextRole}` } as Prisma.RoleUncheckedCreateInput,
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
    },
  });

  // Remove other role assignments (single role per user)
  await prisma.userRole.deleteMany({
    where: {
      userId: target.id,
      roleId: { not: role.id },
    },
  });

  // If the target was an intern and is moving to a non-intern role (Staff/Admin),
  // sync the profile so they stop reading as an intern. Never clobber "probation".
  const wasIntern = targetRoleName === RoleName.INTERNSHIP || target.profile?.employeeType === "intern";
  if (wasIntern) {
    const profileSync: { employeeType?: string; position?: string } = { employeeType: "regular" };
    if (!target.profile?.position || target.profile?.position === "Internship") {
      profileSync.position = "Staff";
    }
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

  return Response.json({
    user: {
      id: updated!.id,
      name: updated!.profile?.name || updated!.name,
      role: clientRole(updatedRoleName!),
      position: updated!.profile?.position || (updatedRoleName === RoleName.HR ? "Admin" : updatedRoleName === RoleName.NOT_YET_ROLE ? "Not yet role" : "Staff"),
    },
    message: body.role === "hr"
      ? `${updated!.profile?.name || updated!.name} is now Admin.`
      : `${updated!.profile?.name || updated!.name} is now Staff.`,
  });
}
