// src/app/api/v1/attendance/today/route.ts
// Retrieve today's attendance record for the authenticated employee.

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/server/database/prisma";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";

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

function getPhnomPenhWorkDate(): Date {
  const phnomPenhDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  return new Date(`${phnomPenhDate}T00:00:00+07:00`);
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

    const workDate = getPhnomPenhWorkDate();

    const attendance = await prisma.attendance.findUnique({
      where: {
        userId_workDate: {
          userId,
          workDate,
        },
      },
      include: {
        events: {
          orderBy: { scannedAt: "asc" },
        },
      },
    });

    if (!attendance) {
      return NextResponse.json({
        attendance: null,
        message: "No attendance record for today.",
      });
    }

    return NextResponse.json({
      attendance: {
        id: attendance.id,
        workDate: attendance.workDate,
        status: attendance.status,
        note: attendance.note,
        morningIn: attendance.morningIn,
        lunchOut: attendance.lunchOut,
        afternoonIn: attendance.afternoonIn,
        endOut: attendance.endOut,
        events: attendance.events.map((e) => ({
          id: e.id,
          eventType: e.eventType,
          scannedAt: e.scannedAt,
        })),
        createdAt: attendance.createdAt,
        updatedAt: attendance.updatedAt,
      },
    });
  } catch (error) {
    console.error("[attendance/today] GET failed:", error);
    return NextResponse.json(
      { error: "Failed to retrieve today's attendance." },
      { status: 500 }
    );
  }
}
