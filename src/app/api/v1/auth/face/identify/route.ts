import { NextRequest, NextResponse } from "next/server";

import { identifyEmployee } from "@/lib/face/identify";
import { createPendingFaceToken } from "@/lib/auth/pending-token";

// API routes run on the Node.js runtime by default, which provides the `crypto`
// module used by template-crypto and the face matching code.

/**
 * 1:N face identification for face login (no session required).
 *
 * Receives a freshly captured 128-number descriptor, searches every enrolled
 * employee's template and, on a match, returns the employee's basic profile plus
 * a short-lived, single-use pending token. No authentication session is created
 * here — the employee still has to choose "Login Only" or "Login + Attendance",
 * which is completed at `/api/v1/auth/face/complete`.
 *
 * SECURITY NOTE: This trusts a client-generated descriptor and client-side
 * liveness. It is suitable for learning and local testing only. Production face
 * login requires server-side recognition and presentation-attack detection.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const descriptor = body.descriptor;

    if (
      !Array.isArray(descriptor) ||
      descriptor.length !== 128 ||
      !descriptor.every(
        (value: unknown) =>
          typeof value === "number" && Number.isFinite(value),
      )
    ) {
      return NextResponse.json(
        { success: false, message: "Invalid face descriptor" },
        { status: 400 },
      );
    }

    const match = await identifyEmployee(descriptor);

    if (!match) {
      return NextResponse.json(
        {
          success: false,
          message: "Face not recognized. Please try again or use your password.",
          data: { status: "NOT_RECOGNIZED" },
        },
        { status: 404 },
      );
    }

    const pendingToken = await createPendingFaceToken({
      userId: match.userId,
      descriptor,
    });

    return NextResponse.json({
      success: true,
      message: "Face recognized",
      data: {
        pendingToken,
        employee: {
          fullName: match.fullName,
          email: match.email,
        },
      },
    });
  } catch (error) {
    console.error("Face identify error:", error);

    return NextResponse.json(
      { success: false, message: "Face recognition failed" },
      { status: 500 },
    );
  }
}
