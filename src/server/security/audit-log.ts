// src/server/security/audit-log.ts
//
// Structured security/audit logging with automatic redaction of sensitive
// fields (Phase 8 — protect audit logs). Records security-relevant events
// WITHOUT ever writing passwords, tokens, secrets, or biometric data.
import "server-only";

// Keys whose values must never be logged verbatim.
const SENSITIVE_KEYS = new Set([
  "password",
  "passwordhash",
  "newpassword",
  "confirmpassword",
  "currentpassword",
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "session",
  "sessioncookie",
  "cookie",
  "authorization",
  "apikey",
  "secret",
  "clientsecret",
  "otp",
  "resettoken",
  "qrtoken",
  "faceembedding",
  "facedescriptor",
  "biometric",
]);

export type AuditEvent = {
  action: string; // e.g. "auth.login", "staff.role_changed", "attendance.corrected"
  actorId?: string | null;
  resourceType?: string;
  resourceId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  // Any extra structured fields (will be redacted).
  [key: string]: unknown;
};

const REDACTED = "[REDACTED]";

/** Recursively redact sensitive keys from an arbitrary value. */
function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        out[key] = REDACTED;
      } else {
        out[key] = redact(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Emit a redacted, structured audit event as a single JSON line. Returns the
 * redacted record so callers/tests can assert nothing sensitive leaked.
 */
export function auditLog(event: AuditEvent): Record<string, unknown> {
  const record: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level: "audit",
    ...(redact(event) as Record<string, unknown>),
  };
  // Single-line JSON keeps logs grep-friendly and avoids multi-line injection.
  console.log(JSON.stringify(record));
  return record;
}