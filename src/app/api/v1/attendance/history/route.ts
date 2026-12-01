// src/app/api/v1/attendance/history/route.ts
// Retrieve attendance history for the authenticated employee.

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

export async function GET(request: Request) {
  try {
    const userId = await getAuthenticatedUserId();
    if (!userId) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");

    const defaultStart = new Date();
    defaultStart.setDate(defaultStart.getDate() - 30);
    const defaultEnd = new Date();

    const where: {
      userId: string;
      workDate?: { gte: Date; lte: Date };
    } = {
      userId,
    };

    if (startDate && endDate) {
      where.workDate = {
        gte: new Date(startDate),
        lte: new Date(endDate),
      };
    } else {
      where.workDate = {
        gte: defaultStart,
        lte: defaultEnd,
      };
    }

    const attendance = await prisma.attendance.findMany({
      where,
      include: {
        events: {
          orderBy: { scannedAt: "asc" },
        },
      },
      orderBy: { workDate: "desc" },
    });

    return NextResponse.json({
      attendance: attendance.map((record) => ({
        id: record.id,
        workDate: record.workDate,
        status: record.status,
        note: record.note,
        morningIn: record.morningIn,
        lunchOut: record.lunchOut,
        afternoonIn: record.afternoonIn,
        endOut: record.endOut,
        events: record.events.map((e) => ({
          id: e.id,
          eventType: e.eventType,
          scannedAt: e.scannedAt,
        })),
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      })),
    });
  } catch (error) {
    console.error("[attendance/history] GET failed:", error);
    return NextResponse.json(
      { error: "Failed to retrieve attendance history." },
      { status: 500 }
    );
  }
}
