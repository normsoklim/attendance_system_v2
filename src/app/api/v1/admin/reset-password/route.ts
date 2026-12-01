// src/app/api/v1/admin/reset-password/route.ts

import { prisma } from "@/server/database/prisma";
import bcrypt from "bcryptjs";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json()) as {
    actorId?: string;
    targetUserId?: string;   // single user (backwards compat)
    targetUserIds?: string[]; // multiple users
    newPassword?: string;
  };

  // Resolve the list of target IDs
  const targetIds: string[] = body.targetUserIds?.length
    ? body.targetUserIds
    : body.targetUserId
      ? [body.targetUserId]
      : [];

  if (!body.actorId || targetIds.length === 0 || !body.newPassword?.trim()) {
    return Response.json({ message: "Missing required fields." }, { status: 400 });
  }

  if (body.newPassword.trim().length < 6) {
    return Response.json({ message: "New password must be at least 6 characters." }, { status: 400 });
  }

  // Verify actor is ADMIN (boss)
  const actor = await prisma.user.findUnique({
    where: { id: body.actorId },
    include: { userRoles: { include: { role: true } } },
  });
  if (
    !actor ||
    !actor.userRoles.some(
      (ur) => ur.role.name === "ADMIN" || ur.role.name === "HR" || ur.role.name === "SUPER_ADMIN"
    )
  ) {
    return Response.json({ message: "Only boss, HR, or Super Admin can reset passwords." }, { status: 403 });
  }

  // Find all target users
  const targets = await prisma.user.findMany({
    where: { id: { in: targetIds } },
    include: { userRoles: { include: { role: true } } },
  });

  if (targets.length === 0) {
    return Response.json({ message: "No staff found." }, { status: 404 });
  }

  const hashed = await bcrypt.hash(body.newPassword.trim(), 10);
  const resetNames: string[] = [];
  const skippedNames: string[] = [];

  for (const target of targets) {
  // Boss/HR/Super Admin cannot reset another boss/HR/Super Admin password
  if (
    target.userRoles.some(
      (ur) => ur.role.name === "ADMIN" || ur.role.name === "HR" || ur.role.name === "SUPER_ADMIN"
    ) &&
    target.id !== actor.id
  ) {
    skippedNames.push(target.name);
    continue;
  }

    await prisma.user.update({
      where: { id: target.id },
      data: { password: hashed },
    });
    resetNames.push(target.name);
  }

  const parts: string[] = [];
  if (resetNames.length > 0) {
    parts.push(`Password reset for ${resetNames.join(", ")}.`);
  }
  if (skippedNames.length > 0) {
    parts.push(`Skipped boss accounts: ${skippedNames.join(", ")}.`);
  }

  return Response.json({
    message: parts.join(" ") || "No passwords were reset.",
    resetCount: resetNames.length,
    skippedCount: skippedNames.length,
  });
}
