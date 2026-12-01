// src/app/api/v1/attendance/early-checkout/route.ts
// Early check-out endpoint.
//
// POST /api/v1/attendance/early-checkout
//   Body: { reason: string, session?: "end-of-day" | "lunch", method?: "quick" | "qr" | "FACE" }
//   Records an early check-out for the authenticated employee before the
//   scheduled boundary (end-of-day by default, or lunch when session="lunch").
//   A reason is required and stored on the record.
//
// This is a self-service action from the attendance dashboard — no QR token is
// involved, only the authenticated session. The optional `method` lets the
// face-scan flow label the event as FACE; it defaults to QUICK.

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { AttendanceMethod } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";
import {
  EarlyCheckoutErrorCode,
  recordEarlyCheckout,
} from "@/server/modules/attendance/early-checkout.service";

export const dynamic = "force-dynamic";

const STATUS_BY_CODE: Record<EarlyCheckoutErrorCode, number> = {
  [EarlyCheckoutErrorCode.UNAUTHORIZED]: 401,
  [EarlyCheckoutErrorCode.EMPLOYEE_NOT_FOUND]: 404,
  [EarlyCheckoutErrorCode.REASON_REQUIRED]: 400,
  [EarlyCheckoutErrorCode.NON_WORKING_DAY]: 409,
  [EarlyCheckoutErrorCode.NOT_CHECKED_IN]: 409,
  [EarlyCheckoutErrorCode.ALREADY_CHECKED_OUT]: 409,
  [EarlyCheckoutErrorCode.NOT_EARLY]: 409,
  [EarlyCheckoutErrorCode.CONFLICT]: 409,
  [EarlyCheckoutErrorCode.INTERNAL_ERROR]: 500,
  [EarlyCheckoutErrorCode.LOCATION_REJECTED]: 400,
};

/** Read the authenticated user from the session cookie. */
async function getAuthenticatedUser(): Promise<{ id: string; name: string } | null> {
  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_KEY);
    if (!sessionCookie) return null;

    const stored = JSON.parse(decodeURIComponent(sessionCookie.value));
    const user = stored?.user;
    if (!user || !user.id) return null;

    const dbUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, name: true },
    });

    return dbUser ? { id: dbUser.id, name: dbUser.name } : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    // 1. Authenticate the employee from the session cookie.
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json(
        { success: false, code: "UNAUTHORIZED", message: "Authentication required." },
        { status: 401 },
      );
    }

    // 2. Validate the request body.
    let body: { reason?: unknown; session?: unknown; method?: unknown; location?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { success: false, code: "INVALID_REQUEST", message: "Invalid request body." },
        { status: 400 },
      );
    }

    const reason = typeof body.reason === "string" ? body.reason.trim() : "";

    if (!reason) {
      return NextResponse.json(
        {
          success: false,
          code: EarlyCheckoutErrorCode.REASON_REQUIRED,
          message: "Please tell us why you are checking out early.",
        },
        { status: 400 },
      );
    }

    // The attendance method reflects how the check-out was captured. The
    // face-scan flow sends FACE; the self-service dashboard sends QUICK (the
    // one-tap button). Anything unrecognised falls back to QUICK rather than
    // being mislabelled as a QR scan.
    const method =
      body.method === "FACE"
        ? AttendanceMethod.FACE
        : body.method === "QR"
          ? AttendanceMethod.QR
          : AttendanceMethod.QUICK;

    // Which boundary the early check-out is taken before. Defaults to the
    // end-of-day check-out; "lunch" records an early lunch check-out instead.
    const session = body.session === "lunch" ? "lunch" : "end-of-day";

    // 3. Delegate all business rules to the service.
    const result = await recordEarlyCheckout({
      employeeId: user.id,
      reason,
      session,
      method,
      location: body.location as { latitude: number; longitude: number; accuracy?: number } | undefined,
    });

    if ("code" in result) {
      return NextResponse.json(result, { status: STATUS_BY_CODE[result.code] ?? 400 });
    }

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error("[attendance/early-checkout] POST failed:", error);
    return NextResponse.json(
      {
        success: false,
        code: "INTERNAL_ERROR",
        message: "Early check-out could not be recorded. Please try again.",
      },
      { status: 500 },
    );
  }
}