// src/app/api/v1/face/attendance/route.ts
// Face-recognition attendance endpoint.
//
// POST /api/v1/face/attendance
//   Body: { descriptor: number[] }
//   Verifies the live face descriptor against the employee's enrolled template
//   and, on a match, records ONE attendance event for the current time window
//   (method = FACE). The browser never chooses which event to record.
//
// GET /api/v1/face/attendance
//   Returns enrolment status + today's attendance summary (so the face page can
//   show whether the employee must enrol first and what the next action is).

import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";
import {
  FaceAttendanceErrorCode,
  getFaceEnrollmentStatus,
  recordFaceAttendance,
} from "@/server/modules/attendance/face-attendance.service";
import { getMobileAttendanceStatus } from "@/server/modules/attendance/mobile-attendance.service";
import { FACE_DESCRIPTOR_DIMENSIONS } from "@/lib/face/face-constants";

export const dynamic = "force-dynamic";

const STATUS_BY_CODE: Record<FaceAttendanceErrorCode, number> = {
  [FaceAttendanceErrorCode.UNAUTHORIZED]: 401,
  [FaceAttendanceErrorCode.EMPLOYEE_NOT_FOUND]: 404,
  [FaceAttendanceErrorCode.ACCOUNT_INACTIVE]: 403,
  [FaceAttendanceErrorCode.INVALID_DESCRIPTOR]: 400,
  [FaceAttendanceErrorCode.NOT_ENROLLED]: 403,
  [FaceAttendanceErrorCode.TEMPLATE_UNAVAILABLE]: 503,
  [FaceAttendanceErrorCode.FACE_NOT_RECOGNIZED]: 422,
  [FaceAttendanceErrorCode.NON_WORKING_DAY]: 409,
  [FaceAttendanceErrorCode.ON_LEAVE]: 409,
  [FaceAttendanceErrorCode.NO_SCHEDULED_ACTION]: 400,
  [FaceAttendanceErrorCode.ALREADY_RECORDED]: 409,
  [FaceAttendanceErrorCode.REASON_REQUIRED]: 400,
  [FaceAttendanceErrorCode.CONFLICT]: 409,
  [FaceAttendanceErrorCode.INTERNAL_ERROR]: 500,
  [FaceAttendanceErrorCode.LOCATION_REJECTED]: 400,
};

function isValidDescriptor(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === FACE_DESCRIPTOR_DIMENSIONS &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  );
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
    let body: { descriptor?: unknown; location?: unknown; reason?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { success: false, code: "INVALID_REQUEST", message: "Invalid request body." },
        { status: 400 },
      );
    }

    if (!isValidDescriptor(body.descriptor)) {
      return NextResponse.json(
        {
          success: false,
          code: FaceAttendanceErrorCode.INVALID_DESCRIPTOR,
          message: "A valid face scan is required. Please capture your face again.",
        },
        { status: 400 },
      );
    }

    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim()
        : undefined;

    // 3. Delegate all business rules (verify + record) to the service.
    const result = await recordFaceAttendance({
      employeeId: user.id,
      descriptor: body.descriptor,
      location: body.location as { latitude: number; longitude: number; accuracy?: number } | undefined,
      reason,
    });

    // Narrow on the presence of `code` (failure variant) — matches the mobile
    // attendance route and avoids relying on boolean-discriminant narrowing.
    if ("code" in result) {
      return NextResponse.json(result, { status: STATUS_BY_CODE[result.code] ?? 400 });
    }

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error("[face/attendance] POST failed:", error);
    return NextResponse.json(
      {
        success: false,
        code: "INTERNAL_ERROR",
        message: "Face attendance could not be recorded. Please try again.",
      },
      { status: 500 },
    );
  }
}

export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json(
        { success: false, code: "UNAUTHORIZED", message: "Authentication required." },
        { status: 401 },
      );
    }

    const [enrollment, attendance] = await Promise.all([
      getFaceEnrollmentStatus(user.id),
      getMobileAttendanceStatus(user.id),
    ]);

    return NextResponse.json({ success: true, data: { enrollment, attendance } });
  } catch (error) {
    console.error("[face/attendance] GET failed:", error);
    return NextResponse.json(
      {
        success: false,
        code: "INTERNAL_ERROR",
        message: "Could not load face attendance status.",
      },
      { status: 500 },
    );
  }
}