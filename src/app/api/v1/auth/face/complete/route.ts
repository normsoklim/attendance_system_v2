import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/database/prisma";
import { RoleName } from "@prisma/client";
import { SESSION_COOKIE_KEY, SESSION_TTL_SECONDS } from "@/app/lib/session";
import { redeemPendingFaceToken } from "@/lib/auth/pending-token";
import { recordFaceAttendance } from "@/server/modules/attendance/face-attendance.service";
import { prismaRoleToClient } from "@/server/security/rbac";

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
 * 3. Create the authenticated session.
 * 4. If the employee chose "Login + Attendance", record the appropriate
 *    attendance event for the current time window.
 *
 * The browser never sends an eventType, workDate or timestamp — the server is
 * the single source of truth for which event (if any) is recorded.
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

    const { pendingToken, action } = result.data;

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

    let attendance: any = null;

    if (action === "LOGIN_WITH_ATTENDANCE") {
      // Only employees record attendance. Keep this list in sync with
      // EMPLOYEE_ROLES in face-attendance.service.ts so every eligible role
      // records attendance instead of being silently skipped.
      const employeeRoles: RoleName[] = [
        RoleName.STAFF,
        RoleName.HR,
        RoleName.INTERNSHIP,
        RoleName.NOT_YET_ROLE,
        RoleName.SUPER_ADMIN,
        RoleName.BOSS,
        RoleName.ADMIN,
      ];

      if (employeeRoles.includes(roleName)) {
        const descriptor = pending.descriptor;
        if (descriptor) {
          const result = await recordFaceAttendance({
            employeeId: user.id,
            descriptor,
          });

          if ("code" in result) {
            attendance = {
              status: "ERROR",
              event: null,
              eventLabel: null,
              flag: result.code,
              message: result.message,
              recordedAt: null,
            };
          } else if (result.outcome === "early_checkout_prompt") {
            // The face matched before the scheduled end-of-day time. In the login
            // flow we cannot prompt interactively, so sign the user in without
            // recording attendance and let them check out from the dashboard.
            attendance = {
              status: "EARLY_CHECKOUT_AVAILABLE",
              event: null,
              eventLabel: null,
              flag: "EARLY_CHECKOUT_PROMPT",
              message: result.message,
              recordedAt: null,
            };
          } else {
            attendance = {
              status: "RECORDED",
              event: result.data.eventType,
              eventLabel: result.data.eventType,
              flag: null,
              message: result.message,
              recordedAt: result.data.scannedAt,
            };
          }
        } else {
          attendance = {
            status: "SKIPPED",
            event: null,
            eventLabel: null,
            flag: null,
            message: "No face descriptor available. Please use the attendance page to record attendance.",
            recordedAt: null,
          };
        }
      }
    }

    const response = NextResponse.json({
      success: true,
      message: "Face login successful",
      data: {
        user: sessionUser,
        attendance: attendance || {
          status: "SKIPPED",
          event: null,
          eventLabel: null,
          flag: null,
          message: "Logged in without recording attendance.",
          recordedAt: null,
        },
      },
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
