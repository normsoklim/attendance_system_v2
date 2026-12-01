// src/server/modules/attendance/attendance-token.service.ts
// Permanent QR token handling for attendance scanning.
//
// The attendance station shows exactly TWO QR codes forever: one for check-in
// and one for check-out. The raw tokens are fixed constants (not random and not
// stored in any database table), so the displayed QR codes never change and
// never expire. Validation is a simple constant comparison — there is no
// AttendanceToken table anymore.

import { AttendanceEventType } from "@prisma/client";

export type AttendanceCategory = "check-in" | "check-out";

const CHECK_IN_EVENTS: AttendanceEventType[] = [
  AttendanceEventType.MORNING_IN,
  AttendanceEventType.AFTERNOON_IN,
];
const CHECK_OUT_EVENTS: AttendanceEventType[] = [
  AttendanceEventType.LUNCH_OUT,
  AttendanceEventType.END_OF_DAY_OUT,
];

export function getTokenCategory(eventType: AttendanceEventType): AttendanceCategory {
  return CHECK_OUT_EVENTS.includes(eventType) ? "check-out" : "check-in";
}

// The two permanent raw tokens embedded in the check-in / check-out QR codes.
// They are fixed constants so the QR codes never change. They are not secrets
// (anyone can scan them) — authorization comes from the employee's login
// session plus the time/event rules enforced at scan time.
const PERMANENT_CHECK_IN_TOKEN =
  "7f3c9a1e5d2b48c6e0a9f3b7d1c5e2048a6b3d9f1c7e5024681ace0246813579bdf";
const PERMANENT_CHECK_OUT_TOKEN =
  "d2e4f6a8c0b1392547e5d7c9a1b3f5d7e9c1a3b5d7f9012468ace13579bdf24680ace";
const PERMANENT_TOKEN_EXPIRES_AT = new Date("2999-12-31T23:59:59.000Z");

// Internal identifiers for the two permanent tokens (no DB rows).
const CHECK_IN_TOKEN_ID = "permanent-check-in";
const CHECK_OUT_TOKEN_ID = "permanent-check-out";

export interface GeneratedToken {
  /** Raw token to display in QR code */
  token: string;
  /** Event type this token authorizes */
  eventType: AttendanceEventType;
  /** Category: check-in or check-out */
  category: AttendanceCategory;
  /** Expiry timestamp (far future for the permanent tokens) */
  expiresAt: Date;
  /** Seconds until expiry */
  expiresInSeconds: number;
}

export interface ValidatedToken {
  /** Stable identifier for the token (constant, not a DB id) */
  id: string;
  /** Event type this token authorizes */
  eventType: AttendanceEventType;
  /** Expiry timestamp */
  expiresAt: Date;
  /** Always null — permanent tokens are never revoked */
  revokedAt: null;
}

/**
 * Return the two permanent QR tokens (check-in and check-out). These never
 * change and never expire, so the attendance station displays the same QR
 * codes forever without refreshing. No database access is required.
 */
export async function getOrCreatePermanentCheckInCheckOutTokens(): Promise<{
  checkIn: GeneratedToken;
  checkOut: GeneratedToken;
}> {
  const expiresInSeconds = Math.max(
    0,
    Math.ceil((PERMANENT_TOKEN_EXPIRES_AT.getTime() - Date.now()) / 1000)
  );

  return {
    checkIn: {
      token: PERMANENT_CHECK_IN_TOKEN,
      eventType: AttendanceEventType.MORNING_IN,
      category: "check-in",
      expiresAt: PERMANENT_TOKEN_EXPIRES_AT,
      expiresInSeconds,
    },
    checkOut: {
      token: PERMANENT_CHECK_OUT_TOKEN,
      eventType: AttendanceEventType.END_OF_DAY_OUT,
      category: "check-out",
      expiresAt: PERMANENT_TOKEN_EXPIRES_AT,
      expiresInSeconds,
    },
  };
}

/**
 * Validate a raw scanned token against the two permanent tokens.
 * Returns token metadata when it matches one of them, otherwise null.
 * The token is never consumed, so any number of employees can scan it.
 */
export async function validateAttendanceToken(
  rawToken: string
): Promise<ValidatedToken | null> {
  if (rawToken === PERMANENT_CHECK_IN_TOKEN) {
    return {
      id: CHECK_IN_TOKEN_ID,
      eventType: AttendanceEventType.MORNING_IN,
      expiresAt: PERMANENT_TOKEN_EXPIRES_AT,
      revokedAt: null,
    };
  }

  if (rawToken === PERMANENT_CHECK_OUT_TOKEN) {
    return {
      id: CHECK_OUT_TOKEN_ID,
      eventType: AttendanceEventType.END_OF_DAY_OUT,
      expiresAt: PERMANENT_TOKEN_EXPIRES_AT,
      revokedAt: null,
    };
  }

  return null;
}

/** Exposed for callers that need the raw permanent tokens (e.g. display pages). */
export const PERMANENT_TOKENS = {
  checkIn: PERMANENT_CHECK_IN_TOKEN,
  checkOut: PERMANENT_CHECK_OUT_TOKEN,
} as const;
