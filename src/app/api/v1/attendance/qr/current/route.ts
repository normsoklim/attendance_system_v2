// src/app/api/v1/attendance/qr/current/route.ts
// Retrieve the active QR token for display on the attendance scanning station.
// The QR code identifies the permitted attendance event based on the current time.

import { NextResponse } from "next/server";
import { prisma } from "@/server/database/prisma";
import { AttendanceEventType } from "@prisma/client";
import { getActiveTokenForEvent } from "@/server/modules/attendance/attendance-token.service";

function getPhnomPenhMinutes(date: Date = new Date()): number {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value])
  );
  return Number(parts.hour) * 60 + Number(parts.minute);
}

export const dynamic = "force-dynamic";

/**
 * Determine which attendance event should be displayed based on the current time.
 * Uses the company schedule to map time periods to events.
 */
function determineCurrentEvent(
  schedule: {
    morningCheckInTime: string;
    lateAfter: string;
    lunchCheckOutTime: string;
    afternoonCheckInTime: string;
    endOfDayCheckOutTime: string;
    absentDetectionTime: string;
  },
  nowMinutes: number
): AttendanceEventType | null {
  const morningStart = parseTime(schedule.morningCheckInTime); // 08:00
  const lunchStart = parseTime(schedule.lunchCheckOutTime); // 12:00
  const afternoonStart = parseTime(schedule.afternoonCheckInTime); // 13:00
  const endOfDayStart = parseTime(schedule.endOfDayCheckOutTime); // 17:00

  // Morning check-in period: from start of day until lunch. This keeps the
  // check-in QR available for late arrivals after the 09:00 absence cutoff.
  if (nowMinutes >= morningStart && nowMinutes < lunchStart) {
    return AttendanceEventType.MORNING_IN;
  }

  // Lunch check-out period: around 12:00
  if (nowMinutes >= lunchStart && nowMinutes < afternoonStart) {
    return AttendanceEventType.LUNCH_OUT;
  }

  // Afternoon check-in period: from 13:00 until end of day
  if (nowMinutes >= afternoonStart && nowMinutes < endOfDayStart) {
    return AttendanceEventType.AFTERNOON_IN;
  }

  // End-of-day check-out period: from 17:00 onwards
  if (nowMinutes >= endOfDayStart) {
    return AttendanceEventType.END_OF_DAY_OUT;
  }

  // Before morning check-in time - still show MORNING_IN for early arrivals
  if (nowMinutes < morningStart) {
    return AttendanceEventType.MORNING_IN;
  }

  return null;
}

function parseTime(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export async function GET() {
  try {
    // Get the active company schedule
    const schedule = await prisma.companySchedule.findFirst({
      where: { isActive: true },
    });

    if (!schedule) {
      return NextResponse.json(
        { error: "No active company schedule configured." },
        { status: 500 }
      );
    }

    // Determine the current event based on time
    const nowMinutes = getPhnomPenhMinutes();
    const currentEvent = determineCurrentEvent(
      schedule as {
        morningCheckInTime: string;
        lateAfter: string;
        lunchCheckOutTime: string;
        afternoonCheckInTime: string;
        endOfDayCheckOutTime: string;
        absentDetectionTime: string;
      },
      nowMinutes
    );

    if (!currentEvent) {
      return NextResponse.json({
        eventType: null,
        token: null,
        expiresInSeconds: null,
        message: "No active attendance event at this time.",
      });
    }

    // Get the active QR token for this event
    const activeToken = await getActiveTokenForEvent(currentEvent);

    if (!activeToken) {
      return NextResponse.json(
        { error: "No active QR token available for this event." },
        { status: 503 }
      );
    }

    // Note: We don't return the raw token here - only the frontend QR display
    // page (server-side rendered) can request the raw token separately.
    // This endpoint returns metadata about the active token.
    const expiresInSeconds = Math.max(
      0,
      Math.ceil((activeToken.expiresAt.getTime() - Date.now()) / 1000)
    );

    return NextResponse.json({
      eventType: currentEvent,
      tokenId: activeToken.id,
      expiresAt: activeToken.expiresAt,
      expiresInSeconds,
      message: `Active QR for ${currentEvent}`,
    });
  } catch (error) {
    console.error("[attendance/qr/current] GET failed:", error);
    return NextResponse.json(
      { error: "Failed to retrieve active QR token." },
      { status: 500 }
    );
  }
}
