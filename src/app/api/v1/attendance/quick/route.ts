// src/app/api/v1/attendance/quick/route.ts
// Quick check-in / check-out endpoint.
//
// POST /api/v1/attendance/quick
//   Body: { intent: "check-in" | "check-out" }
//   Records ONE attendance event for the authenticated employee. The backend
//   decides which event (morning in / lunch out / afternoon in / end of day out)
//   based on the employee's intent and existing records for today.
//
// This is a self-service action from the attendance dashboard — no QR token or
// face scan is involved, only the authenticated session.

import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";
import {
  QuickAttendanceErrorCode,
  recordQuickAttendance,
} from "@/server/modules/attendance/quick-attendance.service";

export const dynamic = "force-dynamic";

const STATUS_BY_CODE: Record<QuickAttendanceErrorCode, number> = {
  [QuickAttendanceErrorCode.UNAUTHORIZED]: 401,
  [QuickAttendanceErrorCode.EMPLOYEE_NOT_FOUND]: 404,
  [QuickAttendanceErrorCode.ACCOUNT_INACTIVE]: 403,
  [QuickAttendanceErrorCode.NON_WORKING_DAY]: 409,
  [QuickAttendanceErrorCode.ON_LEAVE]: 409,
  [QuickAttendanceErrorCode.NO_ACTION]: 400,
  [QuickAttendanceErrorCode.ALREADY_RECORDED]: 409,
  [QuickAttendanceErrorCode.REASON_REQUIRED]: 400,
  [QuickAttendanceErrorCode.CONFLICT]: 409,
  [QuickAttendanceErrorCode.INTERNAL_ERROR]: 500,
  [QuickAttendanceErrorCode.LOCATION_REJECTED]: 400,
};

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
    let body: { intent?: unknown; location?: unknown; reason?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { success: false, code: "INVALID_REQUEST", message: "Invalid request body." },
        { status: 400 },
      );
    }

    const intent = body.intent;
    if (intent !== "check-in" && intent !== "check-out") {
      return NextResponse.json(
        {
          success: false,
          code: "INVALID_REQUEST",
          message: 'intent must be either "check-in" or "check-out".',
        },
        { status: 400 },
      );
    }

    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim()
        : undefined;

    // 3. Delegate all business rules to the service.
    const result = await recordQuickAttendance({
      employeeId: user.id,
      intent,
      location: body.location as { latitude: number; longitude: number; accuracy?: number } | undefined,
      reason,
    });

    if ("code" in result) {
      return NextResponse.json(result, {
        status: STATUS_BY_CODE[result.code] ?? 400,
      });
    }

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error("[attendance/quick] POST failed:", error);
    return NextResponse.json(
      {
        success: false,
        code: "INTERNAL_ERROR",
        message: "Attendance could not be recorded. Please try again.",
      },
      { status: 500 },
    );
  }
}