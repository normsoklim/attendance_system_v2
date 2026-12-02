// src/shared/security/crypto.ts
//
// Application-level authenticated encryption for particularly sensitive fields
// (e.g. phone numbers, biometric templates) stored in PostgreSQL (Phase 8).
//
// - Algorithm: AES-256-GCM (authenticated encryption).
// - Key: 32 bytes provided via the ENCRYPTION_KEY environment variable
//   (64 hex chars or base64). The key is NEVER read from the database or logged.
// - Ciphertext format: base64( iv(12) || authTag(16) || ciphertext ).
//
// This is opt-in: callers must explicitly encrypt/decrypt. Passwords must be
// hashed (bcrypt/Argon2), never encrypted reversibly.
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";

const ALGO = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

function getKey(): Buffer | null {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) return null;

  // Accept 64-char hex first, then base64; finally derive via SHA-256 so any
  // sufficiently strong passphrase yields a 32-byte key.
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");

  try {
    const b64 = Buffer.from(raw, "base64");
    if (b64.length === 32) return b64;
  } catch {
    /* fall through to derivation */
  }

  // Derive a deterministic 32-byte key from the provided secret.
  return createHash("sha256").update(raw).digest();
}

/** True when an encryption key is configured. */
export function hasEncryptionKey(): boolean {
  return getKey() !== null;
}

/**
 * Encrypt a UTF-8 string. Returns `null` when no key is configured or the
 * input is empty. Never throws on missing key (fail closed = store nothing).
 */
export function encryptString(plaintext: string): string | null {
  const key = getKey();
  if (!key || plaintext.length === 0) return null;

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGO, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([iv, tag, ciphertext]).toString("base64");
}

/**
 * Decrypt a value produced by {@link encryptString}. Returns `null` on any
 * failure (missing key, tampered ciphertext, wrong key) rather than throwing.
 */
export function decryptString(payload: string | null | undefined): string | null {
  if (!payload) return null;
  const key = getKey();
  if (!key) return null;

  try {
    const buf = Buffer.from(payload, "base64");
    if (buf.length <= IV_BYTES + TAG_BYTES) return null;

    const iv = buf.subarray(0, IV_BYTES);
    const tag = buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = buf.subarray(IV_BYTES + TAG_BYTES);

    const decipher = createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}