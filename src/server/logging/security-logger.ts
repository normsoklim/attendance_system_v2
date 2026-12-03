// src/server/logging/security-logger.ts
//
// Security event logger (Phase 9). Records authentication / attendance /
// permission / admin events as structured, REDACTED logs and (optionally)
// dispatches an alert to administrators.
//
// Never logs passwords, tokens, cookies, encryption keys, or biometric data:
// sensitive keys are redacted before the record is written.
import "server-only";
import { logger } from "./logger";
import { sendSecurityAlert } from "./alert";
import { parseDeviceInfo } from "@/server/security/device-info";

export type SecurityEventName =
  | "LOGIN_SUCCESS"
  | "LOGIN_FAILED"
  | "LOGIN_BLOCKED"
  | "LOGIN_RATE_LIMITED"
  | "LOGOUT"
  | "PASSWORD_RESET_REQUESTED"
  | "PASSWORD_CHANGED"
  | "GOOGLE_LOGIN_SUCCESS"
  | "TELEGRAM_LOGIN_SUCCESS"
  | "FACE_LOGIN_FAILED"
  | "SESSION_REVOKED"
  | "ATTENDANCE_CREATED"
  | "ATTENDANCE_DUPLICATE_BLOCKED"
  | "ATTENDANCE_UNAUTHORIZED_ATTEMPT"
  | "ATTENDANCE_CORRECTION_REQUESTED"
  | "ATTENDANCE_CORRECTION_APPROVED"
  | "ATTENDANCE_MODIFIED"
  | "FACE_VERIFICATION_FAILED"
  | "PERMISSION_DENIED"
  | "ROLE_CHANGED";

const SENSITIVE_KEYS = new Set([
  "password", "passwordhash", "newpassword", "confirmpassword", "currentpassword",
  "token", "accesstoken", "refreshtoken", "idtoken", "session", "cookie",
  "authorization", "apikey", "secret", "clientsecret", "otp", "resettoken",
  "qrtoken", "faceembedding", "facedescriptor", "biometric",
]);

const REDACTED = "[REDACTED]";

function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.has(k.toLowerCase()) ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export type SecurityEventFields = {
  actorId?: string | null;
  resourceType?: string;
  resourceId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
};

/**
 * Record a security event. Returns the redacted record (for tests/assertions).
 * When `alert` is true, a best-effort admin notification is dispatched.
 */
export function logSecurityEvent(
  event: SecurityEventName,
  fields: SecurityEventFields = {},
  opts: { alert?: boolean; priority?: "low" | "medium" | "high" | "critical" } = {}
): Record<string, unknown> {
  const record: Record<string, unknown> = {
    event,
    ...(redact(fields) as Record<string, unknown>),
    timestamp: new Date().toISOString(),
  };

  // Enrich with structured device info derived from the User-Agent so every
  // security event (and its alert) records WHICH device triggered it. The raw
  // userAgent is already in the record; `device` is the parsed, safe summary.
  if (typeof record.userAgent === "string" && record.userAgent) {
    const info = parseDeviceInfo(record.userAgent);
    record.device = {
      type: info.deviceType,
      os: info.os,
      browser: info.browser,
    };
  }

  // Security events are always captured at "warn" so they stand out.
  logger.warn(record);

  if (opts.alert) {
    void sendSecurityAlert(event, opts.priority ?? "medium", record);
  }

  return record;
}