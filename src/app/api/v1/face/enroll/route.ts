// src/app/api/v1/face/enroll/route.ts
// Face enrolment endpoint.
//
// POST /api/v1/face/enroll
//   Body: { descriptor: number[]; modelVersion?: string; consentAt?: string }
//   Encrypts and stores the 128-D descriptor produced in the browser (by the
//   face-api.js models in public/models/face-recognition) as the employee's
//   active FaceProfile template.
//
// GET /api/v1/face/enroll
//   Returns the current enrolment status for the authenticated employee.

import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";
import { storeFaceTemplate } from "@/lib/face/recognition";
import { FACE_DESCRIPTOR_DIMENSIONS, FACE_RECOGNITION_MODEL_VERSION } from "@/lib/face/face-constants";
import { isFaceTemplateEncryptionConfigured } from "@/lib/face/template-crypto";
import { getFaceEnrollmentStatus } from "@/server/modules/attendance/face-attendance.service";

export const dynamic = "force-dynamic";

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
    let body: { descriptor?: unknown; modelVersion?: unknown; consentAt?: unknown };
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
          code: "INVALID_DESCRIPTOR",
          message: "A valid 128-dimension face descriptor is required to enrol.",
        },
        { status: 400 },
      );
    }

    // The client averages and L2-normalises the three enrolment samples before
    // submitting. Reject anything that is not unit-length so a malformed or
    // forged descriptor cannot be stored as the employee's template.
    const magnitude = Math.sqrt(
      body.descriptor.reduce((sum, value) => sum + value * value, 0),
    );

    if (magnitude < 0.99 || magnitude > 1.01) {
      return NextResponse.json(
        {
          success: false,
          code: "INVALID_DESCRIPTOR",
          message: "The face descriptor must be normalized before enrolment.",
        },
        { status: 400 },
      );
    }

    // 3. Enrolment requires the server-side encryption key to be configured.
    if (!isFaceTemplateEncryptionConfigured()) {
      console.error("[face/enroll] FACE_TEMPLATE_ENCRYPTION_KEY is not configured.");
      return NextResponse.json(
        {
          success: false,
          code: "STORAGE_UNAVAILABLE",
          message:
            "Face enrolment is not available because the server encryption key is missing. Contact your administrator.",
        },
        { status: 503 },
      );
    }

    const modelVersion =
      typeof body.modelVersion === "string" && body.modelVersion.trim()
        ? body.modelVersion.trim().slice(0, 64)
        : FACE_RECOGNITION_MODEL_VERSION;

    const consentAt =
      typeof body.consentAt === "string" && !Number.isNaN(Date.parse(body.consentAt))
        ? new Date(body.consentAt)
        : new Date();

    // 4. Encrypt and store the template (plaintext descriptor never persisted).
    const profile = await storeFaceTemplate({
      userId: user.id,
      descriptor: body.descriptor,
      modelVersion,
      consentAt,
    });

    return NextResponse.json({
      success: true,
      message: "Your face has been enrolled successfully.",
      data: {
        status: profile.status,
        modelVersion: profile.modelVersion,
        enrolledAt: profile.enrolledAt ? profile.enrolledAt.toISOString() : null,
      },
    });
  } catch (error) {
    console.error("[face/enroll] POST failed:", error);
    return NextResponse.json(
      {
        success: false,
        code: "INTERNAL_ERROR",
        message: "Face enrolment failed. Please try again.",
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

    const status = await getFaceEnrollmentStatus(user.id);
    return NextResponse.json({ success: true, data: status });
  } catch (error) {
    console.error("[face/enroll] GET failed:", error);
    return NextResponse.json(
      { success: false, code: "INTERNAL_ERROR", message: "Could not load enrolment status." },
      { status: 500 },
    );
  }
}