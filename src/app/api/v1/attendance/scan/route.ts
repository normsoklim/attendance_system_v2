// src/app/api/v1/attendance/scan/route.ts
// Employee scan submission endpoint.
// The frontend submits the QR token and the scan category (check-in or check-out).
// The backend obtains the employee from the authenticated session and validates
// that the determined attendance event matches the QR category.

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/server/database/prisma";
import { scanAttendance } from "@/server/modules/attendance/attendance.service";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";

export const dynamic = "force-dynamic";

/**
 * Read the authenticated user from the session cookie.
 * The session cookie is set by the login API and contains the user data.
 */
async function getAuthenticatedUser(): Promise<{ id: string; name: string } | null> {
  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_KEY);
    if (!sessionCookie) return null;

    const stored = JSON.parse(decodeURIComponent(sessionCookie.value));
    const user = stored?.user;
    if (!user || !user.id) return null;

    // Verify the user still exists in the database
    const dbUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, name: true },
    });

    return dbUser ? { id: dbUser.id, name: dbUser.name } : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    // 1. Authenticate the employee from the session
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json(
        { success: false, code: "UNAUTHENTICATED", message: "Authentication required." },
        { status: 401 }
      );
    }

    // 2. Validate the request body - token is required, category and reason are optional
    // (backend determines category from the token if not provided)
    const body = (await request.json()) as { token?: string; category?: string; reason?: string; location?: unknown };
    const rawToken = body.token?.trim();
    const category = body.category?.trim() as "check-in" | "check-out" | undefined;
    const reason = body.reason?.trim();

    if (!rawToken) {
      return NextResponse.json(
        { success: false, code: "MISSING_TOKEN", message: "QR token is required." },
        { status: 400 }
      );
    }

    // 3. Call the attendance service (owns all business rules)
    const result = await scanAttendance(
      user.id,
      rawToken,
      reason,
      category,
      body.location as { latitude: number; longitude: number; accuracy?: number } | undefined,
    );

    if (!result.success) {
      const errorResult = result as { code: string; message: string };
      const statusCode = errorResult.code === "DUPLICATE_SCAN" ? 409 : 400;
      return NextResponse.json(
        {
          success: false,
          code: errorResult.code,
          message: errorResult.message,
        },
        { status: statusCode }
      );
    }

    // 4. Return success response
    return NextResponse.json({
      success: true,
      message: result.message,
      data: {
        eventType: result.eventType,
        scannedAt: result.scannedAt.toISOString(),
        attendanceStatus: result.attendanceStatus,
        nextEvent: result.nextEvent,
      },
    });
  } catch (error) {
    console.error("[attendance/scan] POST failed:", error);
    return NextResponse.json(
      {
        success: false,
        code: "INTERNAL_ERROR",
        message: "Attendance scan failed. Please try again.",
      },
      { status: 500 }
    );
  }
}
