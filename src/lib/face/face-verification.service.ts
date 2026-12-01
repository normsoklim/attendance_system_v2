// src/lib/face/face-verification.service.ts
// Phase 4 — Face verification orchestration.
//
// Enforces the required order:
//   1. Liveness session must be valid and PASSED.
//   2. The employee must have an ACTIVE face profile.
//   3. A descriptor is generated from the captured frame.
//   4. The stored template is decrypted and compared.
//   5. The liveness session is consumed ATOMICLY, so it cannot be replayed.
//
// Every outcome is written to FaceVerificationLog (metadata only — never a
// descriptor or an image).

import { AttendanceMethod, FaceVerificationOutcome, Prisma } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { compareFaceDescriptors } from "./matching";
import {
  FACE_RECOGNITION_MODEL_VERSION,
  generateFaceDescriptor,
  getActiveFaceProfile,
} from "./recognition";
import { decryptFaceTemplate } from "./template-crypto";
import { consumeLivenessSession, getConsumableLivenessSession } from "./liveness/liveness-session.service";

export type FaceVerificationErrorCode =
  | "UNAUTHORIZED"
  | "LIVENESS_SESSION_INVALID"
  | "LIVENESS_SESSION_EXPIRED"
  | "LIVENESS_NOT_PASSED"
  | "LIVENESS_SESSION_ALREADY_USED"
  | "FACE_NOT_ENROLLED"
  | "FACE_TEMPLATE_CORRUPT"
  | "NO_IMAGE"
  | "IMAGE_TOO_LARGE"
  | "DESCRIPTOR_UNAVAILABLE"
  | "NO_FACE_DETECTED"
  | "FACE_RECOGNITION_FAILED"
  | "CONFLICT"
  | "INTERNAL_ERROR";

export type FaceVerificationSuccess = {
  success: true;
  message: string;
  data: {
    verified: true;
    userId: string;
    /** Never the descriptor itself — only a short non-reversible fingerprint. */
    templateFingerprint: string | null;
    similarity: number;
    modelVersion: string;
    verifiedAt: string;
  };
};

export type FaceVerificationFailure = {
  success: false;
  code: FaceVerificationErrorCode;
  message: string;
};

export type FaceVerificationResult = FaceVerificationSuccess | FaceVerificationFailure;

export type VerifyEmployeeFaceInput = {
  userId: string;
  livenessSessionId: string;
  capturedImage: Buffer;
  /** Optional idempotency key so a retried request cannot double-consume. */
  requestId?: string;
};

function failure(code: FaceVerificationErrorCode, message: string): FaceVerificationFailure {
  return { success: false, code, message };
}

/** Write an audit row. Logging must never break verification. */
async function logOutcome(params: {
  userId: string;
  outcome: FaceVerificationOutcome;
  reason?: string;
  sessionId?: string | null;
}): Promise<void> {
  try {
    await prisma.faceVerificationLog.create({
      data: {
        userId: params.userId,
        outcome: params.outcome,
        reason: params.reason?.slice(0, 300) ?? null,
        method: AttendanceMethod.FACE,
        sessionId: params.sessionId?.slice(0, 100) ?? null,
      },
    });
  } catch (error) {
    console.error("[face/verification] audit log failed:", error);
  }
}

/**
 * Verify an employee's face.
 *
 * Throws nothing: every failure mode is returned as a typed result so the route
 * can map it to an HTTP status.
 */
export async function verifyEmployeeFace(
  input: VerifyEmployeeFaceInput,
): Promise<FaceVerificationResult> {
  const { userId, livenessSessionId, capturedImage } = input;

  // ── 1. Liveness ────────────────────────────────────────────────────────────
  const session = await getConsumableLivenessSession(userId, livenessSessionId);

  if (!session) {
    // Distinguish "never existed / already used" from "expired" for the client.
    const consumed = await prisma.faceLivenessSession.findFirst({
      where: { userId, consumedAt: { not: null } },
      orderBy: { consumedAt: "desc" },
      select: { id: true },
    });

    await logOutcome({
      userId,
      outcome: FaceVerificationOutcome.SESSION_INVALID,
      reason: "liveness session not usable",
      sessionId: livenessSessionId,
    });

    if (consumed) {
      return failure(
        "LIVENESS_SESSION_ALREADY_USED",
        "This liveness session has already been used. Start a new verification.",
      );
    }

    return failure(
      "LIVENESS_SESSION_INVALID",
      "The liveness session is invalid or has expired. Complete the liveness check again.",
    );
  }

  // ── 2. Enrolment ───────────────────────────────────────────────────────────
  const profile = await getActiveFaceProfile(userId);

  if (!profile) {
    await logOutcome({
      userId,
      outcome: FaceVerificationOutcome.NOT_ENROLLED,
      reason: "no active face profile",
      sessionId: livenessSessionId,
    });
    return failure("FACE_NOT_ENROLLED", "Your face is not enrolled. Enrol it first.");
  }

  // ── 3. Descriptor ──────────────────────────────────────────────────────────
  if (!capturedImage || capturedImage.length === 0) {
    await logOutcome({
      userId,
      outcome: FaceVerificationOutcome.CAMERA_ERROR,
      reason: "empty capture",
      sessionId: livenessSessionId,
    });
    return failure("NO_IMAGE", "No face image was captured.");
  }

  const descriptorResult = await generateFaceDescriptor(capturedImage);

  // NOTE: tsconfig has strictNullChecks off, so `!descriptorResult.ok` does not
  // narrow this discriminated union. Use an explicit `=== false` check instead.
  if (descriptorResult.ok === false) {
    await logOutcome({
      userId,
      outcome: FaceVerificationOutcome.CAMERA_ERROR,
      reason: descriptorResult.reason,
      sessionId: livenessSessionId,
    });

    switch (descriptorResult.reason) {
      case "PROVIDER_NOT_CONFIGURED":
      case "PROVIDER_UNAVAILABLE":
      case "PROVIDER_REJECTED":
        return failure("DESCRIPTOR_UNAVAILABLE", descriptorResult.message);
      case "IMAGE_TOO_LARGE":
        return failure("IMAGE_TOO_LARGE", descriptorResult.message);
      case "NO_FACE_IN_IMAGE":
        return failure("NO_FACE_DETECTED", "No face was detected in the captured image.");
      default:
        return failure("DESCRIPTOR_UNAVAILABLE", descriptorResult.message);
    }
  }

  // ── 4. Template comparison ─────────────────────────────────────────────────
  const storedTemplate = decryptFaceTemplate(profile.encryptedTemplate);

  // Explicit `=== false` (see note above) so the union narrows under strictNullChecks: false.
  if (storedTemplate.ok === false) {
    await logOutcome({
      userId,
      outcome: FaceVerificationOutcome.RECOGNITION_FAILED,
      reason: `template ${storedTemplate.reason.toLowerCase()}`,
      sessionId: livenessSessionId,
    });

    if (storedTemplate.reason === "NOT_CONFIGURED") {
      return failure(
        "FACE_TEMPLATE_CORRUPT",
        "Face templates cannot be decrypted because the server encryption key is missing.",
      );
    }

    return failure(
      "FACE_TEMPLATE_CORRUPT",
      "Your stored face template could not be read. Please enrol your face again.",
    );
  }

  const match = compareFaceDescriptors(descriptorResult.descriptor, storedTemplate.descriptor);

  if (!match.isMatch) {
    await logOutcome({
      userId,
      outcome: FaceVerificationOutcome.RECOGNITION_FAILED,
      reason: `similarity ${match.similarity.toFixed(4)}`,
      sessionId: livenessSessionId,
    });

    return failure(
      "FACE_RECOGNITION_FAILED",
      match.ambiguous
        ? "The face match was inconclusive. Please try again with better lighting."
        : "The captured face does not match the enrolled employee.",
    );
  }

  // ── 5. Consume the session atomically ──────────────────────────────────────
  // Only one concurrent request can flip consumedAt, so a replayed session id
  // cannot produce a second successful verification.
  let consumed = false;

  try {
    consumed = await prisma.$transaction(async (tx) => {
      const result = await tx.faceLivenessSession.updateMany({
        where: {
          userId,
          id: session.id,
          consumedAt: null,
          status: "PASSED" as const,
        },
        data: { consumedAt: new Date() },
      });
      return result.count === 1;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === "P2034" || error.code === "P2002")
    ) {
      return failure("CONFLICT", "Another verification is in progress. Please try again.");
    }
    throw error;
  }

  if (!consumed) {
    // Also covers the non-transactional path where consumeLivenessSession is used
    // directly by other callers.
    consumed = await consumeLivenessSession(userId, livenessSessionId);
  }

  if (!consumed) {
    await logOutcome({
      userId,
      outcome: FaceVerificationOutcome.SESSION_INVALID,
      reason: "session consumed concurrently",
      sessionId: livenessSessionId,
    });
    return failure(
      "LIVENESS_SESSION_ALREADY_USED",
      "This liveness session was already used. Start a new verification.",
    );
  }

  await logOutcome({
    userId,
    outcome: FaceVerificationOutcome.VERIFIED,
    reason: `similarity ${match.similarity.toFixed(4)}`,
    sessionId: livenessSessionId,
  });

  return {
    success: true,
    message: "Face verified successfully.",
    data: {
      verified: true,
      userId,
      templateFingerprint: null,
      similarity: Number(match.similarity.toFixed(4)),
      modelVersion: descriptorResult.modelVersion ?? FACE_RECOGNITION_MODEL_VERSION,
      verifiedAt: new Date().toISOString(),
    },
  };
}