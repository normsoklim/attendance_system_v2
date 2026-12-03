import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/database/prisma";
import { SESSION_COOKIE_KEY, SESSION_TTL_SECONDS } from "@/app/lib/session";
import { redeemPendingFaceToken } from "@/lib/auth/pending-token";
import { prismaRoleToClient } from "@/server/security/rbac";
import { loginBlockedMessage } from "@/server/modules/auth/employmentStatus";

// API routes run on the Node.js runtime by default.

// The pending token embeds the 128-D face descriptor, so it is much longer than a
// normal session id. Allow enough room for the signed descriptor payload.
const completeSchema = z.object({
  pendingToken: z.string().min(1).max(16384),
  action: z.enum(["LOGIN_ONLY", "LOGIN_WITH_ATTENDANCE"]),
});

/**
 * Completes face login (no prior session required).
 *
 * Flow:
 * 1. Validate and redeem the short-lived, single-use pending token from
 *    `/api/v1/auth/face/identify`. An invalid, expired or reused token is rejected.
 * 2. Load the user and confirm the account is active.
 * 3. Create the authenticated session and set the session cookie.
 *
 * This route ONLY establishes the session. Recording attendance (when the
 * employee chose "Login + Attendance") is done by the client afterwards through
 * the SAME endpoint the attendance screen uses — `POST /api/v1/face/attendance`
 * — so both flows share identical time-window / location / reason rules.
 *
 * SECURITY NOTE: Face login trusts a client-generated descriptor and client-side
 * liveness from the identify step. This is prototype-level; production requires
 * server-side recognition and presentation-attack detection.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const result = completeSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json(
        { success: false, message: "Invalid input" },
        { status: 400 },
      );
    }

    const { pendingToken } = result.data;

    const pending = await redeemPendingFaceToken(pendingToken);

    if (!pending) {
      return NextResponse.json(
        {
          success: false,
          message: "Your face scan expired. Please scan your face again.",
          data: { status: "TOKEN_INVALID" },
        },
        { status: 401 },
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: pending.userId },
      include: { userRoles: { include: { role: true } } },
    });

    if (!user) {
      return NextResponse.json(
        { success: false, message: "Account not found" },
        { status: 401 },
      );
    }

    // Block users whose employment has ended (e.g. resigned) from logging in.
    const blockedMessage = loginBlockedMessage(user.status);
    if (blockedMessage) {
      return NextResponse.json(
        { success: false, message: blockedMessage, data: { status: "ACCOUNT_INACTIVE" } },
        { status: 403 },
      );
    }

    const roleName = user.userRoles[0]?.role?.name;
    if (!roleName) {
      return NextResponse.json(
        { success: false, message: "Account has no role assigned" },
        { status: 401 },
      );
    }

    // Map database role to client role
    const clientRole = prismaRoleToClient(roleName);

    // Create the authenticated session
    const sessionUser = {
      id: user.id,
      staffId: user.id,
      username: user.name,
      email: user.email,
      phone: user.phone,
      role: clientRole,
      name: user.name,
      photoUrl: undefined,
    };

    const payload = encodeURIComponent(JSON.stringify({ user: sessionUser, lastSeen: Date.now() }));

    const response = NextResponse.json({
      success: true,
      message: "Face login successful",
      data: { user: sessionUser },
    });

    // Set the session cookie so the middleware recognises the user as authenticated
    response.cookies.set(SESSION_COOKIE_KEY, payload, {
      maxAge: SESSION_TTL_SECONDS,
      path: "/",
      sameSite: "lax",
    });

    return response;
  } catch (error) {
    console.error("Face login complete error:", error);

    return NextResponse.json(
      { success: false, message: "Unable to complete face login" },
      { status: 500 },
    );
  }
}
