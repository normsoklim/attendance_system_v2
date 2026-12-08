// src/app/api/v1/attendance/mobile/route.ts
// Mobile GPS attendance endpoint.
//
// POST /api/v1/attendance/mobile
//   Body: { latitude, longitude, accuracy, idempotencyKey? }
//   Records ONE automatic attendance action (backend decides which).
//
// GET /api/v1/attendance/mobile
//   Returns today's attendance summary and the next available action.

import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";
import {
  getMobileAttendanceStatus,
  MobileAttendanceErrorCode,
  recordMobileAttendance,
} from "@/server/modules/attendance/mobile-attendance.service";

export const dynamic = "force-dynamic";

const STATUS_BY_CODE: Record<MobileAttendanceErrorCode, number> = {
  [MobileAttendanceErrorCode.UNAUTHORIZED]: 401,
  [MobileAttendanceErrorCode.EMPLOYEE_NOT_FOUND]: 404,
  [MobileAttendanceErrorCode.ACCOUNT_INACTIVE]: 403,
  [MobileAttendanceErrorCode.NO_ACTIVE_OFFICE]: 503,
  [MobileAttendanceErrorCode.LOCATION_PERMISSION_REQUIRED]: 400,
  [MobileAttendanceErrorCode.LOCATION_INACCURATE]: 400,
  [MobileAttendanceErrorCode.OUTSIDE_OFFICE_RADIUS]: 400,
  [MobileAttendanceErrorCode.NO_SCHEDULED_ACTION]: 400,
  [MobileAttendanceErrorCode.ALREADY_RECORDED]: 409,
  [MobileAttendanceErrorCode.NON_WORKING_DAY]: 409,
  [MobileAttendanceErrorCode.ON_LEAVE]: 409,
  [MobileAttendanceErrorCode.INVALID_REQUEST]: 400,
  [MobileAttendanceErrorCode.CONFLICT]: 409,
  [MobileAttendanceErrorCode.INTERNAL_ERROR]: 500,
};

export async function POST(request: Request) {
  try {
    // 1. Authenticate the employee from the session cookie.
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json(
        { success: false, code: "UNAUTHORIZED", message: "Authentication required." },
        { status: 401 }
      );
    }

    // 2. Validate the request body.
    let body: {
      latitude?: unknown;
      longitude?: unknown;
      accuracy?: unknown;
      idempotencyKey?: unknown;
    };

    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { success: false, code: "INVALID_REQUEST", message: "Invalid request body." },
        { status: 400 }
      );
    }

    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    const accuracy = Number(body.accuracy);

    if (
      body.latitude === undefined ||
      body.longitude === undefined ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude)
    ) {
      return NextResponse.json(
        {
          success: false,
          code: "LOCATION_PERMISSION_REQUIRED",
          message: "Location coordinates are required to record attendance.",
        },
        { status: 400 }
      );
    }

    const idempotencyKey =
      typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim().slice(0, 100)
        : undefined;

    // 3. Delegate all business rules to the attendance service.
    const result = await recordMobileAttendance({
      employeeId: user.id,
      location: {
        latitude,
        longitude,
        accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : Number.MAX_SAFE_INTEGER,
      },
      idempotencyKey,
    });

    if ("code" in result) {
      return NextResponse.json(result, {
        status: STATUS_BY_CODE[result.code] ?? 400,
      });
    }

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error("[attendance/mobile] POST failed:", error);
    return NextResponse.json(
      {
        success: false,
        code: "INTERNAL_ERROR",
        message: "Attendance could not be recorded. Please try again.",
      },
      { status: 500 }
    );
  }
}

export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json(
        { success: false, code: "UNAUTHORIZED", message: "Authentication required." },
        { status: 401 }
      );
    }

    const status = await getMobileAttendanceStatus(user.id);
    return NextResponse.json({ success: true, data: status });
  } catch (error) {
    console.error("[attendance/mobile] GET failed:", error);
    return NextResponse.json(
      {
        success: false,
        code: "INTERNAL_ERROR",
        message: "Could not load today's attendance.",
      },
      { status: 500 }
    );
  }
}