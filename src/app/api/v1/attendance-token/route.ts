// src/app/api/v1/attendance-token/route.ts

import { createAttendanceToken } from "@/server/modules/attendance-token/qrToken";
import type { AttendanceAction } from "@/shared/types";

export const dynamic = "force-dynamic";

function nowCambodia() {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date()).map((p) => [p.type, p.value])
  );
  return `${parts.hour}:${parts.minute}`;
}

function minutesFrom(time: string) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function isInWindow(open: string, close: string) {
  const now = minutesFrom(nowCambodia());
  return now >= minutesFrom(open) && now <= minutesFrom(close);
}

export async function GET(request: Request) {
  const configuredBase = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");
  const canonicalBase = "https://attendancesystemv2.vercel.app";
  const legacyHosts = [
    "attendancesystemv2.vercel.app",
    "aa-attendance.vercel.app",
    "attendance-tracking-dkar.vercel.app",
  ];
  const requestOrigin = new URL(request.url).origin;
  const isProductionHost = legacyHosts.includes(new URL(request.url).hostname);
  const candidateBase = process.env.VERCEL_ENV === "production" || isProductionHost
    ? canonicalBase
    : configuredBase || requestOrigin;
  const base = legacyHosts.includes(new URL(candidateBase).hostname)
    ? canonicalBase
    : candidateBase;

  const createScanPayload = (action: AttendanceAction) => {
    const token = createAttendanceToken(action);
    return {
      action,
      token,
      scanUrl: `${base}/?attendanceToken=${encodeURIComponent(token)}&attendanceAction=${encodeURIComponent(action)}`,
    };
  };

  const morningInActive = isInWindow("07:30", "09:00");
  const lunchOutActive = isInWindow("12:00", "13:00");
  const afternoonInActive = isInWindow("13:00", "17:00");
  const endOutActive = isInWindow("17:00", "23:59");

  return Response.json({
    morningIn: createScanPayload("morningIn"),
    lunchOut: createScanPayload("lunchOut"),
    afternoonIn: createScanPayload("afternoonIn"),
    endOut: createScanPayload("endOut"),
    morningInActive,
    lunchOutActive,
    afternoonInActive,
    endOutActive,
    expiresInSeconds: null,
  });
}
