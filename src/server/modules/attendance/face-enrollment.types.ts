// src/server/modules/attendance/face-enrollment.types.ts
// Phase 2 — Face enrolment contracts (types only, no runtime logic).
//
// Phase 2 keeps the camera and face detection entirely in the browser. This
// file documents the boundary: what the browser is allowed to produce, and what
// the backend will accept in Phase 3. Nothing here performs identity
// verification, liveness detection, or biometric storage — those are Phase 3/4
// responsibilities and must run on the server.

/** Lifecycle of an employee's face enrolment record. */
export type FaceEnrollmentStatus = "PENDING" | "ACTIVE" | "REVOKED";

/**
 * A temporary face sample captured in the browser during Phase 2.
 *
 * The sample is a plain JPEG frame. It is NOT a face embedding and it is NOT
 * proof of identity. It must never be treated as a verified biometric.
 */
export type FaceSampleDraft = {
  /** MIME type of the captured frame. Phase 2 always produces "image/jpeg". */
  mimeType: "image/jpeg";
  /** Raw JPEG bytes. Kept client-side in Phase 2; never persisted. */
  bytes: Blob;
  /** Size of the captured frame in bytes, for UI feedback only. */
  byteSize: number;
  /** ISO timestamp of when the frame was captured on the device. */
  capturedAt: string;
};

/**
 * Payload the browser will send to the backend in Phase 3 to enrol a face.
 *
 * Phase 2 only produces `FaceSampleDraft`; the transformation into
 * `FaceEnrollmentSubmission` (embedding extraction, encryption, consent
 * recording) happens server-side.
 */
export type FaceEnrollmentSubmission = {
  /** Authenticated employee the sample belongs to. */
  userId: string;
  /** Model version used to produce the embedding. */
  modelVersion: string;
  /** Encryption scheme identifier for the stored template. */
  encryptionVersion: string;
  /** Employee consent timestamp (ISO). Required before enrolment. */
  consentAt: string;
};

/**
 * Result returned by the server after a successful enrolment.
 *
 * The encrypted template never leaves the server. The client only learns that
 * enrolment succeeded and which model version is now active.
 */
export type FaceEnrollmentResult =
  | { success: true; status: Exclude<FaceEnrollmentStatus, "REVOKED">; modelVersion: string }
  | { success: false; reason: FaceEnrollmentRejection };

/** Reasons the server may reject an enrolment attempt. */
export type FaceEnrollmentRejection =
  | "NO_SAMPLE"
  | "SAMPLE_TOO_SMALL"
  | "NO_FACE_DETECTED"
  | "FACE_NOT_FACEABLE"
  | "CONSENT_REQUIRED"
  | "ALREADY_ENROLLED"
  | "RATE_LIMITED"
  | "STORAGE_UNAVAILABLE";

/**
 * Quality thresholds used by the browser UI in Phase 2.
 *
 * These are initial values for the on-device framing guide only. They are not
 * security controls and must be re-calibrated on real employee devices.
 */
export const FACE_CAMERA_THRESHOLDS = {
  /** Minimum detection confidence for a usable face. */
  minDetectionConfidence: 0.65,
  /** Minimum face width as a fraction of the frame width. */
  minFaceWidthRatio: 0.22,
  /** Maximum face width as a fraction of the frame width. */
  maxFaceWidthRatio: 0.65,
  /** Accepted horizontal centre range (mirrored coordinates). */
  centerXRange: [0.3, 0.7] as const,
  /** Accepted vertical centre range. */
  centerYRange: [0.25, 0.75] as const,
  /** Accepted mean-luma range (0–255) for usable lighting. */
  brightnessRange: [45, 235] as const,
} as const;

/**
 * Explicit non-goals for Phase 2. Kept here so later phases cannot silently
 * assume that a browser-side detection is an authenticated identity check.
 */
export const FACE_PHASE_2_LIMITATIONS = [
  "FaceDetector reports presence and position only — it does not identify the employee.",
  "A detected face is not proof of liveness; photo and video spoofs are out of scope until Phase 4.",
  "No biometric template is generated, encrypted, or stored in Phase 2.",
  "A browser capture must never be used on its own to approve attendance.",
] as const;