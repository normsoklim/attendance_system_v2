// src/lib/face/recognition.ts
// Phase 3/4 — Face recognition engine boundary.
//
// IMPORTANT: this project does not ship a trained face-embedding model. The
// browser runs MediaPipe FaceDetector (presence + bounding box) and MediaPipe
// FaceLandmarker (468 landmarks) for liveness measurement. Neither produces a
// biometric descriptor.
//
// This module therefore defines the recognition CONTRACT and a pluggable
// descriptor provider:
//
//   • If FACE_RECOGNITION_DESCRIPTOR_PROVIDER is unset (default), descriptor
//     generation is UNAVAILABLE and verification fails closed. No fake
//     embeddings are ever produced.
//   • A real provider (a face-embedding model such as FaceNet/ArcFace served by
//     an internal API, or a native on-device model) can be plugged in without
//     touching the verification flow.
//
// Failing closed is deliberate: a liveness check plus a missing descriptor must
// never be treated as a successful identity match.

import crypto from "crypto";
import { FaceProfileStatus } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { compareFaceDescriptors, normaliseDescriptor } from "./matching";
import { decryptFaceTemplate, FACE_TEMPLATE_ENCRYPTION_VERSION } from "./template-crypto";

/** Descriptor dimensions the rest of the system expects. */
export const FACE_DESCRIPTOR_DIMENSIONS = 128;

/** Identifies the recognition model that produced a descriptor. */
export const FACE_RECOGNITION_MODEL_VERSION = "unconfigured-v0";

export type DescriptorProviderName = "unconfigured" | "http";

/** Why a descriptor could not be produced. */
export type DescriptorFailure =
  | "PROVIDER_NOT_CONFIGURED"
  | "NO_FACE_IN_IMAGE"
  | "IMAGE_TOO_LARGE"
  | "PROVIDER_REJECTED"
  | "PROVIDER_UNAVAILABLE"
  | "INVALID_DESCRIPTOR";

export type DescriptorResult =
  | { ok: true; descriptor: number[]; modelVersion: string; provider: DescriptorProviderName }
  | { ok: false; reason: DescriptorFailure; message: string };

/** Maximum accepted capture size (bytes) for descriptor generation. */
export const MAX_FACE_IMAGE_BYTES = 2 * 1024 * 1024;

function configuredProvider(): DescriptorProviderName {
  return process.env.FACE_RECOGNITION_DESCRIPTOR_PROVIDER === "http" ? "http" : "unconfigured";
}

/**
 * Generate a face descriptor from a captured JPEG frame.
 *
 * The default implementation fails closed. When a provider is configured, the
 * image is forwarded to it and the returned embedding is validated for shape and
 * finiteness before use.
 */
export async function generateFaceDescriptor(image: Buffer): Promise<DescriptorResult> {
  const provider = configuredProvider();

  if (provider === "unconfigured") {
    return {
      ok: false,
      reason: "PROVIDER_NOT_CONFIGURED",
      message:
        "No face descriptor provider is configured on this server. Face recognition cannot run.",
    };
  }

  if (!Buffer.isBuffer(image) || image.length === 0) {
    return { ok: false, reason: "NO_FACE_IN_IMAGE", message: "The captured image is empty." };
  }

  if (image.length > MAX_FACE_IMAGE_BYTES) {
    return {
      ok: false,
      reason: "IMAGE_TOO_LARGE",
      message: "The captured image is too large to process.",
    };
  }

  const endpoint = process.env.FACE_RECOGNITION_DESCRIPTOR_URL?.trim();
  if (!endpoint) {
    return {
      ok: false,
      reason: "PROVIDER_NOT_CONFIGURED",
      message: "FACE_RECOGNITION_DESCRIPTOR_URL is not configured.",
    };
  }

  const timeoutMs = Number(process.env.FACE_RECOGNITION_TIMEOUT_MS ?? 4000);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/octet-stream",
        authorization: `Bearer ${process.env.FACE_RECOGNITION_SERVICE_TOKEN ?? ""}`,
      },
      // `Buffer<ArrayBufferLike>` is not assignable to BodyInit under newer
      // @types/node; wrap in Uint8Array to satisfy the fetch type signature.
      body: new Uint8Array(image),
      signal: AbortSignal.timeout(Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 4000),
    });

    if (response.status === 422) {
      return { ok: false, reason: "NO_FACE_IN_IMAGE", message: "No face was found in the capture." };
    }

    if (!response.ok) {
      return {
        ok: false,
        reason: "PROVIDER_REJECTED",
        message: `The recognition provider rejected the request (${response.status}).`,
      };
    }

    const payload: unknown = await response.json();
    const descriptor = extractDescriptor(payload);

    if (!descriptor) {
      return {
        ok: false,
        reason: "INVALID_DESCRIPTOR",
        message: "The recognition provider returned an invalid descriptor.",
      };
    }

    return {
      ok: true,
      descriptor: normaliseDescriptor(descriptor),
      modelVersion: extractModelVersion(payload) ?? FACE_RECOGNITION_MODEL_VERSION,
      provider,
    };
  } catch (error) {
    console.error("[face/recognition] descriptor provider failed:", error);
    return {
      ok: false,
      reason: "PROVIDER_UNAVAILABLE",
      message: "The recognition service is unavailable. Please try again later.",
    };
  }
}

/** Accept either `{ descriptor: number[] }` or a bare `number[]` response. */
function extractDescriptor(payload: unknown): number[] | null {
  const candidate = Array.isArray(payload)
    ? payload
    : typeof payload === "object" && payload !== null && "descriptor" in payload
      ? (payload as { descriptor?: unknown }).descriptor
      : null;

  if (!Array.isArray(candidate) || candidate.length !== FACE_DESCRIPTOR_DIMENSIONS) {
    return null;
  }

  if (!candidate.every((value) => typeof value === "number" && Number.isFinite(value))) {
    return null;
  }

  return candidate as number[];
}

function extractModelVersion(payload: unknown): string | null {
  if (typeof payload === "object" && payload !== null && "modelVersion" in payload) {
    const value = (payload as { modelVersion?: unknown }).modelVersion;
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/** Load an employee's active face profile, if any. */
export async function getActiveFaceProfile(userId: string) {
  const profile = await prisma.faceProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      userId: true,
      encryptedTemplate: true,
      encryptionVersion: true,
      modelVersion: true,
      status: true,
      consentAt: true,
      enrolledAt: true,
      revokedAt: true,
    },
  });

  if (!profile) return null;
  if (profile.status !== FaceProfileStatus.ACTIVE) return null;
  if (!profile.encryptedTemplate) return null;

  return profile;
}

/**
 * Enrol (or replace) an employee's face template.
 *
 * The descriptor is encrypted before it reaches the database; the plaintext
 * embedding never leaves this function.
 */
export async function storeFaceTemplate(params: {
  userId: string;
  descriptor: number[];
  modelVersion: string;
  consentAt: Date;
}) {
  const { userId, descriptor, modelVersion, consentAt } = params;

  const { encryptFaceTemplate } = await import("./template-crypto");
  const encryptedTemplate = encryptFaceTemplate(normaliseDescriptor(descriptor));

  return prisma.faceProfile.upsert({
    where: { userId },
    update: {
      encryptedTemplate,
      encryptionVersion: FACE_TEMPLATE_ENCRYPTION_VERSION,
      modelVersion,
      status: FaceProfileStatus.ACTIVE,
      consentAt,
      enrolledAt: new Date(),
      revokedAt: null,
    },
    create: {
      userId,
      encryptedTemplate,
      encryptionVersion: FACE_TEMPLATE_ENCRYPTION_VERSION,
      modelVersion,
      status: FaceProfileStatus.ACTIVE,
      consentAt,
      enrolledAt: new Date(),
    },
    select: { id: true, status: true, modelVersion: true, enrolledAt: true },
  });
}

/** Fingerprint of a template, for audit logs without exposing the template. */
export function templateFingerprint(encryptedTemplate: string): string {
  return crypto.createHash("sha256").update(encryptedTemplate).digest("hex").slice(0, 16);
}

/** Outcome of comparing a live descriptor against an employee's stored template. */
export type FaceVerificationResult =
  | { status: "MATCH"; similarity: number; distance: number }
  | { status: "AMBIGUOUS"; similarity: number; distance: number }
  | { status: "NO_MATCH"; similarity: number; distance: number }
  | { status: "NOT_ENROLLED" }
  | { status: "TEMPLATE_UNAVAILABLE"; reason: string };

/**
 * Verify a freshly generated face descriptor against the employee's enrolled
 * template (1:1 verification).
 *
 * The descriptor is produced in the browser by the face-api.js models in
 * `public/models/face-recognition/`. The stored template is decrypted inside
 * this function only; the plaintext embedding never leaves the server.
 *
 * Returns a structured result (never throws) so the caller can log the score,
 * record a FaceVerificationLog, and decide whether to accept the attendance
 * scan. A missing/again-unusable template fails closed (no match).
 */
export async function verifyFaceDescriptor(params: {
  userId: string;
  descriptor: number[];
}): Promise<FaceVerificationResult> {
  const { userId, descriptor } = params;

  if (
    !Array.isArray(descriptor) ||
    descriptor.length !== FACE_DESCRIPTOR_DIMENSIONS ||
    !descriptor.every((value) => typeof value === "number" && Number.isFinite(value))
  ) {
    return { status: "TEMPLATE_UNAVAILABLE", reason: "The supplied face descriptor is malformed." };
  }

  const profile = await getActiveFaceProfile(userId);
  if (!profile) {
    return { status: "NOT_ENROLLED" };
  }

  const decrypted = decryptFaceTemplate(profile.encryptedTemplate);

  // The failure variant carries a `reason`; the success variant carries the
  // `descriptor`. Narrowing on the presence of `reason` keeps this robust.
  if ("reason" in decrypted) {
    // Template could not be decrypted (wrong key, tampered row, or not configured).
    return { status: "TEMPLATE_UNAVAILABLE", reason: decrypted.reason };
  }

  const candidate = normaliseDescriptor(descriptor);
  const stored = normaliseDescriptor(decrypted.descriptor);
  const match = compareFaceDescriptors(candidate, stored);

  if (match.isMatch) {
    return { status: "MATCH", similarity: match.similarity, distance: match.distance };
  }
  if (match.ambiguous) {
    return { status: "AMBIGUOUS", similarity: match.similarity, distance: match.distance };
  }
  return { status: "NO_MATCH", similarity: match.similarity, distance: match.distance };
}