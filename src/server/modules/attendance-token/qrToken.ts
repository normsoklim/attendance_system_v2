// src/server/modules/attendance-token/qrToken.ts

import crypto from "crypto";
import type { AttendanceAction } from "@/shared/types";

const TOKEN_SECRET = process.env.ATTENDANCE_QR_SECRET || "ann-local-attendance-secret";
const ATTENDANCE_ACTIONS = ["morningIn", "lunchOut", "afternoonIn", "endOut"] satisfies AttendanceAction[];

function todayPhnomPenh(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", TOKEN_SECRET).update(payload).digest("hex").slice(0, 24);
}

function isAttendanceAction(value: string): value is AttendanceAction {
  return ATTENDANCE_ACTIONS.includes(value as AttendanceAction);
}

export function createAttendanceToken(action: AttendanceAction): string {
  const payload = `ann-attendance:${action}:forever`;
  return `${action}.forever.${sign(payload)}`;
}

export function verifyAttendanceToken(token?: string, expectedAction?: AttendanceAction): boolean {
  if (!token) return false;

  const [action, scope, signature] = token.split(".");

  if (!isAttendanceAction(action)) return false;

  if (expectedAction && action !== expectedAction) return false;

  if (!scope || !signature) return false;

  if (scope === "forever") {
    return createAttendanceToken(action) === token;
  }

  const today = todayPhnomPenh();
  if (scope !== today) return false;

  const legacyPayload = `ann-attendance:${action}:${scope}`;
  const expectedLegacyToken = `${action}.${scope}.${sign(legacyPayload)}`;
  return expectedLegacyToken === token;
}
