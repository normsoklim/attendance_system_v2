// src/app/api/v1/auth/users/[id]/approve/route.ts
//
// Admin endpoint to approve or reject a pending self-registered user.
//
//   PATCH /api/v1/auth/users/:id/approve  { "action": "approve" | "reject" }
//
// Only users with a role at or above "hr" may approve/reject. Approving sets
// pendingApproval = false so the user can log in; rejecting deletes the
// pending account entirely.
//
// A Telegram alert is sent when a new account self-registers
// (see src/app/api/v1/auth/route.ts). Admins can act on that alert directly
// from Telegram via the reg:approve/reg:reject inline buttons, or use this
// REST endpoint from the admin UI.

import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";
import { logSecurityEvent } from "@/server/logging/security-logger";

export const dynamic = "force-dynamic";

const ADMIN_ROLES = new Set(["hr", "admin", "boss", "super_admin"]);

async function readSessionUser(): Promise<{ id: string; role: string } | null> {
  try {
    const cookieStore = await cookies();
    const cookie = cookieStore.get(SESSION_COOKIE_KEY);
    if (!cookie?.value) return null;
    const stored = JSON.parse(decodeURIComponent(cookie.value)) as {
      user?: { id: string; role: string };
      lastSeen?: number;
    };
    if (!stored.user || !stored.user.id) return null;
    return stored.user;
  } catch {
    return null;
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await readSessionUser();
  if (!actor) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }

  // Only HR and above may approve/reject registrations.
  if (!ADMIN_ROLES.has(actor.role)) {
    return NextResponse.json({ message: "Forbidden." }, { status: 403 });
  }

  const { id: targetId } = await params;
  if (!targetId) {
    return NextResponse.json({ message: "User id is required." }, { status: 400 });
  }

  const body = (await request.json()) as { action?: "approve" | "reject" };
  if (!body.action) {
    return NextResponse.json({ message: "Action is required (approve | reject)." }, { status: 400 });
  }

  const target = await prisma.user.findUnique({
    where: { id: targetId },
    include: { userRoles: { include: { role: true } } },
  });

  if (!target) {
    return NextResponse.json({ message: "User not found." }, { status: 404 });
  }

  if (!target.pendingApproval) {
    return NextResponse.json(
      { message: "This account is not pending approval." },
      { status: 400 },
    );
  }

  // Prevent an admin from approving/rejecting themselves.
  if (target.id === actor.id) {
    return NextResponse.json({ message: "Cannot approve or reject your own account." }, { status: 400 });
  }

  const ip = request.headers.get("x-forwarded-for") ?? request.headers.get("x-real-ip") ?? null;
  const userAgent = request.headers.get("user-agent") ?? undefined;

  if (body.action === "approve") {
    const updated = await prisma.user.update({
      where: { id: targetId },
      data: { pendingApproval: false },
    });

    logSecurityEvent(
      "ROLE_CHANGED",
      {
        actorId: actor.id,
        ipAddress: ip,
        userAgent,
        metadata: { reason: "registration_approved", targetId: updated.id, targetName: updated.name },
      },
      { alert: true, priority: "medium" },
    );

    return NextResponse.json({
      message: "Account approved. The user can now log in.",
      user: { id: updated.id, name: updated.name, email: updated.email },
    });
  }

  // reject — delete the pending account
  await prisma.user.delete({ where: { id: targetId } });

  logSecurityEvent(
    "ROLE_CHANGED",
    {
      actorId: actor.id,
      ipAddress: ip,
      userAgent,
      metadata: { reason: "registration_rejected", targetId, targetName: target.name },
    },
    { alert: true, priority: "medium" },
  );

  return NextResponse.json({
    message: "Account rejected and deleted.",
  });
}
