// src/app/api/v1/attendance/qr/display/route.ts
// Returns two QR tokens: one for check-in events and one for check-out events.
// The backend determines the actual attendance event at scan time based on
// the current time and the employee's existing attendance records.
// This endpoint is protected and should only be accessed by the QR display page.

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/server/database/prisma";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";
import {
  getOrCreatePermanentCheckInCheckOutTokens,
} from "@/server/modules/attendance/attendance-token.service";

export const dynamic = "force-dynamic";

async function getAuthenticatedUserId(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_KEY);
    if (!sessionCookie) return null;

    const stored = JSON.parse(decodeURIComponent(sessionCookie.value));
    const user = stored?.user;
    if (!user || !user.id) return null;

    return user.id;
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    const userId = await getAuthenticatedUserId();
    if (!userId) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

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

    // Return the two permanent QR tokens (check-in and check-out). These never
    // change and never expire, so the displayed QR codes stay the same forever.
    // Each token can be used by multiple employees. The backend determines the
    // actual attendance event at scan time based on the current time and the
    // employee's existing records.
    const { checkIn, checkOut } =
      await getOrCreatePermanentCheckInCheckOutTokens();

    const checkInExpiresInSeconds = Math.max(
      0,
      Math.ceil((checkIn.expiresAt.getTime() - Date.now()) / 1000)
    );
    const checkOutExpiresInSeconds = Math.max(
      0,
      Math.ceil((checkOut.expiresAt.getTime() - Date.now()) / 1000)
    );

    return NextResponse.json({
      checkIn: {
        token: checkIn.token,
        category: checkIn.category,
        eventType: checkIn.eventType,
        expiresAt: checkIn.expiresAt,
        expiresInSeconds: checkInExpiresInSeconds,
      },
      checkOut: {
        token: checkOut.token,
        category: checkOut.category,
        eventType: checkOut.eventType,
        expiresAt: checkOut.expiresAt,
        expiresInSeconds: checkOutExpiresInSeconds,
      },
      message: "Two QR codes: one for check-in, one for check-out.",
    });
  } catch (error) {
    console.error("[attendance/qr/display] GET failed:", error);
    return NextResponse.json(
      { error: "Failed to retrieve QR display tokens." },
      { status: 500 }
    );
  }
}
