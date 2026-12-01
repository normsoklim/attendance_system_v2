// src/lib/department/department-id-crypto.ts
// Deterministic authenticated encryption for stored Department ids.
//
// Department.id is a primary key referenced by User.departmentId, so the same
// plaintext must always map to the same stored value (otherwise lookups by id
// would break). We therefore use a synthetic-IV construction:
//
//   iv = HMAC-SHA256(key, "department-id-iv:" + plaintext) -> first 12 bytes
//
// Because the IV is derived from the plaintext, encrypting the same id twice
// yields identical ciphertext, while distinct ids derive distinct IVs. The
// ciphertext is still authenticated with AES-256-GCM, so a tampered row fails
// to decrypt.
//
// Storage format (base64url, single string):
//   v1.<iv>.<authTag>.<ciphertext>
//
// Required environment variable:
//   DEPARTMENT_ID_ENCRYPTION_KEY  32-byte key, base64 or hex encoded.

import crypto from "crypto";

export const DEPARTMENT_ID_ENCRYPTION_VERSION = "aes-256-gcm-v1";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;
const IV_DOMAIN = "department-id-iv:";

let cachedKey: Buffer | null = null;

/** Decode a base64 or hex encoded 32-byte key from the environment. */
function loadKey(): Buffer {
  if (cachedKey) return cachedKey;

  const raw = process.env.DEPARTMENT_ID_ENCRYPTION_KEY?.trim();

  if (!raw) {
    throw new Error(
      "DEPARTMENT_ID_ENCRYPTION_KEY is not configured. Department ids cannot be encrypted.",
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
      `DEPARTMENT_ID_ENCRYPTION_KEY must decode to ${KEY_BYTES} bytes (received ${key.length}).`,
    );
  }

  cachedKey = key;
  return key;
}

/** True when a usable encryption key is configured. */
export function isDepartmentIdEncryptionConfigured(): boolean {
  try {
    loadKey();
    return true;
  } catch {
    return false;
  }
}

/** Derive the deterministic 12-byte IV for a plaintext id. */
function deriveIv(key: Buffer, plaintext: string): Buffer {
  return crypto
    .createHmac("sha256", key)
    .update(IV_DOMAIN)
    .update(plaintext)
    .digest()
    .subarray(0, IV_BYTES);
}

/**
 * Encrypt a department id into a storable, deterministic string.
 *
 * The same input always produces the same output so the value can be used as a
 * primary key and in equality lookups.
 */
export function encryptDepartmentId(plainId: string): string {
  const key = loadKey();
  const iv = deriveIv(key, plainId);

  const plaintext = Buffer.from(plainId, "utf8");

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    DEPARTMENT_ID_ENCRYPTION_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/** Result of decrypting a stored department id. */
export type DecryptedDepartmentId =
  | { ok: true; id: string; version: string }
  | { ok: false; reason: "UNSUPPORTED_VERSION" | "MALFORMED" | "AUTH_FAILED" | "NOT_CONFIGURED" };

/**
 * Decrypt a stored department id back to its plaintext.
 *
 * Never throws: a corrupt or tampered row yields `ok: false`.
 */
export function decryptDepartmentId(stored: string | null | undefined): DecryptedDepartmentId {
  if (!stored) return { ok: false, reason: "MALFORMED" };

  const parts = stored.split(".");
  if (parts.length !== 4) return { ok: false, reason: "MALFORMED" };

  const [version, ivPart, tagPart, dataPart] = parts;

  if (version !== DEPARTMENT_ID_ENCRYPTION_VERSION) {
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
    const id = plaintext.toString("utf8");

    if (id.length === 0) return { ok: false, reason: "MALFORMED" };

    return { ok: true, id, version };
  } catch {
    // GCM authentication failure lands here: the row was tampered with or the
    // key changed.
    return { ok: false, reason: "AUTH_FAILED" };
  }
}