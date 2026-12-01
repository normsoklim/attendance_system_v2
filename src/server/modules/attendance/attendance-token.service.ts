// src/server/modules/attendance/attendance-token.service.ts
// Dynamic QR token generation and validation for attendance scanning.
// Uses cryptographically secure random tokens with hashed storage.

import crypto from "crypto";
import { prisma } from "@/server/database/prisma";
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

// The QR is shown on a screen and staff need time to open the scan page,
// allow GPS, and submit. A 45 second lifetime made almost every real scan
// fail with "Invalid or expired QR code".
const TOKEN_TTL_SECONDS = 5 * 60; // 5 minutes

export interface GeneratedToken {
  /** Raw token to display in QR code (never stored) */
  token: string;
  /** Hashed token stored in database */
  tokenHash: string;
  /** Event type this token authorizes */
  eventType: AttendanceEventType;
  /** Category: check-in or check-out */
  category: AttendanceCategory;
  /** Expiry timestamp */
  expiresAt: Date;
  /** Seconds until expiry */
  expiresInSeconds: number;
}

/**
 * Generate a cryptographically secure random token for a given attendance event.
 * The raw token is returned to the caller (for QR display), while only the hash
 * is persisted to the database.
 */
export async function generateAttendanceToken(
  eventType: AttendanceEventType
): Promise<GeneratedToken> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000);

  await prisma.attendanceToken.create({
    data: {
      tokenHash,
      eventType,
      expiresAt,
    },
  });

  return {
    token: rawToken,
    tokenHash,
    eventType,
    category: getTokenCategory(eventType),
    expiresAt,
    expiresInSeconds: TOKEN_TTL_SECONDS,
  };
}

/**
 * Generate a universal QR token that works for all attendance events.
 * The backend determines the specific event based on the current time
 * in Asia/Phnom_Penh timezone when the token is scanned.
 *
 * We intentionally do NOT revoke previously generated universal tokens here.
 * More than one screen can display the QR (attendance page, QR display
 * station, a second monitor, ...). Revoking on every display request made
 * the QR on the other screens invalid.
 */
export async function generateUniversalToken(): Promise<GeneratedToken> {
  return generateAttendanceToken(AttendanceEventType.MORNING_IN);
}

/**
 * Generate both check-in and check-out QR tokens.
 * @deprecated Use generateUniversalToken instead for single QR code workflow.
 */
export async function generateCheckInCheckOutTokens(): Promise<{
  checkIn: GeneratedToken;
  checkOut: GeneratedToken;
}> {
  const [checkIn, checkOut] = await Promise.all([
    generateAttendanceToken(AttendanceEventType.MORNING_IN),
    generateAttendanceToken(AttendanceEventType.END_OF_DAY_OUT),
  ]);
  return { checkIn, checkOut };
}

/**
 * Validate a raw token against stored hashes.
 * Returns the token record if valid and not expired/revoked, otherwise null.
 * Does NOT consume or revoke the token (multiple employees can use the same QR).
 */
export async function validateAttendanceToken(
  rawToken: string
): Promise<{
  id: string;
  eventType: AttendanceEventType;
  expiresAt: Date;
  revokedAt: Date | null;
} | null> {
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");

  const token = await prisma.attendanceToken.findUnique({
    where: { tokenHash },
  });

  if (!token) return null;
  if (token.revokedAt) return null;
  if (token.expiresAt < new Date()) return null;

  return {
    id: token.id,
    eventType: token.eventType,
    expiresAt: token.expiresAt,
    revokedAt: token.revokedAt,
  };
}

/**
 * Revoke a token by its hash. Used when a token is replaced or expired.
 */
export async function revokeAttendanceToken(tokenHash: string): Promise<void> {
  await prisma.attendanceToken.updateMany({
    where: { tokenHash },
    data: { revokedAt: new Date() },
  });
}

/**
 * Revoke all tokens for a given event type (e.g., when rotating to the next event).
 */
export async function revokeTokensForEventType(
  eventType: AttendanceEventType
): Promise<void> {
  await prisma.attendanceToken.updateMany({
    where: { eventType, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Get the currently active (non-expired, non-revoked) token for an event type.
 */
export async function getActiveTokenForEvent(
  eventType: AttendanceEventType
): Promise<{
  id: string;
  eventType: AttendanceEventType;
  expiresAt: Date;
} | null> {
  const token = await prisma.attendanceToken.findFirst({
    where: {
      eventType,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!token) return null;

  return {
    id: token.id,
    eventType: token.eventType,
    expiresAt: token.expiresAt,
  };
}

/**
 * Clean up expired tokens. Can be called periodically.
 */
export async function cleanupExpiredTokens(): Promise<number> {
  const result = await prisma.attendanceToken.updateMany({
    where: {
      expiresAt: { lt: new Date() },
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
  return result.count;
}
