// src/lib/face/template-crypto.ts
// Phase 3/4 — Authenticated encryption for stored face templates.
//
// A face embedding is biometric data: it can never be re-issued like a password.
// Therefore the template is encrypted at rest with AES-256-GCM and the key lives
// in the environment, never in the database.
//
// Storage format (base64url, single string):
//   v1.<iv>.<authTag>.<ciphertext>
//
// Required environment variable:
//   FACE_TEMPLATE_ENCRYPTION_KEY  32-byte key, base64 or hex encoded.

import crypto from "crypto";

export const FACE_TEMPLATE_ENCRYPTION_VERSION = "aes-256-gcm-v1";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // GCM standard nonce length
const KEY_BYTES = 32;

let cachedKey: Buffer | null = null;

/** Decode a base64 or hex encoded 32-byte key from the environment. */
function loadKey(): Buffer {
  if (cachedKey) return cachedKey;

  const raw = process.env.FACE_TEMPLATE_ENCRYPTION_KEY?.trim();

  if (!raw) {
    throw new Error(
      "FACE_TEMPLATE_ENCRYPTION_KEY is not configured. Face templates cannot be encrypted.",
    );
  }

  let key: Buffer;

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    key = Buffer.from(raw, "hex");
  } else {
    key = Buffer.from(raw, "base64");
  }

  if (key.length !== KEY_BYTES) {
    throw new Error(
      `FACE_TEMPLATE_ENCRYPTION_KEY must decode to ${KEY_BYTES} bytes (received ${key.length}).`,
    );
  }

  cachedKey = key;
  return key;
}

/** True when a usable encryption key is configured. */
export function isFaceTemplateEncryptionConfigured(): boolean {
  try {
    loadKey();
    return true;
  } catch {
    return false;
  }
}

/**
 * Encrypt a face descriptor (array of floats) into a storable string.
 *
 * The plaintext is the canonical JSON of the descriptor, so the ciphertext is
 * bound to the exact model output that was enrolled.
 */
export function encryptFaceTemplate(descriptor: number[]): string {
  const key = loadKey();
  const iv = crypto.randomBytes(IV_BYTES);

  const plaintext = Buffer.from(JSON.stringify(descriptor), "utf8");

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    FACE_TEMPLATE_ENCRYPTION_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/** Result of decrypting a stored template. */
export type DecryptedFaceTemplate =
  | { ok: true; descriptor: number[]; version: string }
  | { ok: false; reason: "UNSUPPORTED_VERSION" | "MALFORMED" | "AUTH_FAILED" | "NOT_CONFIGURED" };

/**
 * Decrypt a stored template back into its descriptor.
 *
 * Never throws: a corrupt or tampered row yields `ok: false` so the caller can
 * treat it as a failed verification rather than a server error.
 */
export function decryptFaceTemplate(stored: string | null | undefined): DecryptedFaceTemplate {
  if (!stored) return { ok: false, reason: "MALFORMED" };

  const parts = stored.split(".");
  if (parts.length !== 4) return { ok: false, reason: "MALFORMED" };

  const [version, ivPart, tagPart, dataPart] = parts;

  if (version !== FACE_TEMPLATE_ENCRYPTION_VERSION) {
    return { ok: false, reason: "UNSUPPORTED_VERSION" };
  }

  let key: Buffer;
  try {
    key = loadKey();
  } catch {
    return { ok: false, reason: "NOT_CONFIGURED" };
  }

  try {
    const iv = Buffer.from(ivPart, "base64url");
    const authTag = Buffer.from(tagPart, "base64url");
    const ciphertext = Buffer.from(dataPart, "base64url");

    if (iv.length !== IV_BYTES || authTag.length !== 16) {
      return { ok: false, reason: "MALFORMED" };
    }

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const descriptor: unknown = JSON.parse(plaintext.toString("utf8"));

    if (
      !Array.isArray(descriptor) ||
      descriptor.length === 0 ||
      !descriptor.every((value) => typeof value === "number" && Number.isFinite(value))
    ) {
      return { ok: false, reason: "MALFORMED" };
    }

    return { ok: true, descriptor: descriptor as number[], version };
  } catch {
    // GCM authentication failure lands here: the row was tampered with or the
    // key changed.
    return { ok: false, reason: "AUTH_FAILED" };
  }
}

/** Constant-time equality for two equal-length buffers. */
export function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}