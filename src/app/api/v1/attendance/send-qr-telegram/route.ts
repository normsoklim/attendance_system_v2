// src/app/api/v1/attendance/send-qr-telegram/route.ts
// Manually send an attendance QR code to a staff member's own Telegram chat.
//
// An admin / HR / boss / super admin clicks "Send QR to Telegram" on a staff
// card. The server:
//   1. Authenticates the actor from the session cookie and checks their role.
//   2. Confirms the target employee has an active Telegram connection.
//   3. Picks the check-in / check-out QR token (the current one by default).
//   4. Renders the QR as a PNG and delivers it to the employee's chat.
//
// The employee must have started a conversation with the attendance bot for
// Telegram to deliver the message (same rule as the reminder flow).

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import QRCode from "qrcode";
import { AttendanceEventType, RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";
import { sendAttendanceQrTelegram } from "@/server/integrations/telegram";
import { sendAttendanceReminderEmail } from "@/server/modules/auth/emailService";
import {
  getOrCreatePermanentCheckInCheckOutTokens,
  getTokenCategory,
} from "@/server/modules/attendance/attendance-token.service";
import { LUNCH_WINDOW_END_MINUTES } from "@/server/modules/attendance/utils/attendanceAction";
import { buildAttendanceScanUrl } from "@/features/attendance/utils/scan-url";
import { formatPhnomPenhDate } from "@/server/modules/attendance/utils/phnomPenhTime";

export const dynamic = "force-dynamic";

/** Roles allowed to push a QR code to an employee's Telegram. */
const ALLOWED_ACTOR_ROLES = new Set<RoleName>([
  RoleName.ADMIN,
  RoleName.HR,
  RoleName.BOSS,
  RoleName.SUPER_ADMIN,
]);

const EVENT_LABELS: Record<string, string> = {
  MORNING_IN: "Morning Check-In",
  LUNCH_OUT: "Lunch Check-Out",
  AFTERNOON_IN: "Afternoon Check-In",
  END_OF_DAY_OUT: "End-of-Day Check-Out",
};

/** Read the authenticated user id from the session cookie. */
async function getAuthenticatedUserId(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_KEY);
    if (!sessionCookie) return null;

    const stored = JSON.parse(decodeURIComponent(sessionCookie.value));
    const user = stored?.user;
    if (!user || !user.id) return null;

    return user.id as string;
  } catch {
    return null;
  }
}

function getPhnomPenhMinutes(date: Date = new Date()): number {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return Number(parts.hour) * 60 + Number(parts.minute);
}

function parseTime(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

/** Mirror of the QR display station's "which event is active now" rule. */
function determineCurrentEvent(
  schedule: {
    morningCheckInTime: string;
    lunchCheckOutTime: string;
    afternoonCheckInTime: string;
    endOfDayCheckOutTime: string;
  },
  nowMinutes: number,
): AttendanceEventType {
  const morningStart = parseTime(schedule.morningCheckInTime);
  const lunchStart = parseTime(schedule.lunchCheckOutTime);
  // The lunch break always ends at 13:00, so the lunch check-out QR stays
  // available for the whole 12:00-13:00 break regardless of the configured
  // afternoonCheckInTime.
  const afternoonStart = LUNCH_WINDOW_END_MINUTES;
  const endOfDayStart = parseTime(schedule.endOfDayCheckOutTime);

  if (nowMinutes >= morningStart && nowMinutes < lunchStart) {
    return AttendanceEventType.MORNING_IN;
  }
  if (nowMinutes >= lunchStart && nowMinutes < afternoonStart) {
    return AttendanceEventType.LUNCH_OUT;
  }
  if (nowMinutes >= afternoonStart && nowMinutes < endOfDayStart) {
    return AttendanceEventType.AFTERNOON_IN;
  }
  if (nowMinutes >= endOfDayStart) {
    return AttendanceEventType.END_OF_DAY_OUT;
  }
  // Before morning check-in: still offer the morning check-in QR.
  return AttendanceEventType.MORNING_IN;
}

export async function POST(request: Request) {
  const actorUserId = await getAuthenticatedUserId();
  if (!actorUserId) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  // --- Authorize the actor (admin / hr / boss / super_admin) ---
  const actor = await prisma.user.findUnique({
    where: { id: actorUserId },
    include: { userRoles: { include: { role: true } } },
  });

  const actorRole = actor?.userRoles?.[0]?.role?.name ?? null;
  if (!actorRole || !ALLOWED_ACTOR_ROLES.has(actorRole)) {
    return NextResponse.json(
      { error: "Only admin, HR, boss, or super admin can send QR codes." },
      { status: 403 },
    );
  }

  // --- Parse the request body ---
  let staffId: string | undefined;
  let category: "check-in" | "check-out" | "current" | undefined;
  try {
    const body = (await request.json()) as {
      staffId?: string;
      category?: "check-in" | "check-out" | "current";
    };
    staffId = body.staffId;
    category = body.category ?? "current";
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (!staffId) {
    return NextResponse.json({ error: "staffId is required." }, { status: 400 });
  }

  try {
    // --- Load the target employee and their available channels ---
    const target = await prisma.user.findUnique({
      where: { id: staffId },
      select: {
        id: true,
        name: true,
        email: true,
        telegramId: true,
        telegramChatId: true,
        telegramRemindersEnabled: true,
        profile: { select: { name: true, email: true } },
      },
    });

    if (!target) {
      return NextResponse.json({ error: "Staff not found." }, { status: 404 });
    }

    const chatId = target.telegramChatId || target.telegramId;
    const hasTelegram = target.telegramRemindersEnabled && Boolean(chatId);
    const email = target.profile?.email || target.email || undefined;
    if (!hasTelegram && !email) {
      return NextResponse.json(
        { error: "This employee has neither Telegram nor an email address." },
        { status: 409 },
      );
    }

    // --- Resolve which QR token to send ---
    const { checkIn, checkOut } =
      await getOrCreatePermanentCheckInCheckOutTokens();

    let eventType: AttendanceEventType;
    if (category === "check-in") {
      eventType = checkIn.eventType;
    } else if (category === "check-out") {
      eventType = checkOut.eventType;
    } else {
      // "current" — pick the category that matches the current time.
      const schedule = await prisma.companySchedule.findFirst({
        where: { isActive: true },
      });
      if (!schedule) {
        return NextResponse.json(
          { error: "No active company schedule configured." },
          { status: 500 },
        );
      }
      eventType = determineCurrentEvent(schedule, getPhnomPenhMinutes());
    }

    const token =
      getTokenCategory(eventType) === "check-in" ? checkIn : checkOut;
    const scanUrl = buildAttendanceScanUrl(token.token, token.category);

    // --- Render the QR as a PNG buffer ---
    const qrPng = await QRCode.toBuffer(scanUrl, {
      width: 600,
      margin: 2,
      color: { dark: "#0f1e1a", light: "#FFFFFF" },
    });

    const staffName = target.profile?.name || target.name;
    const eventTypeLabel = EVENT_LABELS[eventType] ?? eventType;
    const channels: string[] = [];

    // --- Email (Gmail) delivery ---
    if (email) {
      const result = await sendAttendanceReminderEmail({
        to: email,
        staffName,
        eventTypeLabel,
        date: formatPhnomPenhDate(new Date()),
        qrPng,
      });
      if (result.success) channels.push("email");
    }

    // --- Telegram delivery ---
    if (hasTelegram) {
      const delivered = await sendAttendanceQrTelegram({
        chatId: chatId as string,
        staffName,
        eventTypeLabel,
        qrPng,
      });
      if (delivered) {
        channels.push("telegram");
      } else {
        // Delivery failed (bot blocked / invalid chat id). Flag for admin review.
        await prisma.user
          .update({
            where: { id: target.id },
            data: { telegramReviewNeeded: true },
          })
          .catch(() => {});
      }
    }

    if (channels.length === 0) {
      return NextResponse.json(
        { error: "Delivery failed on all channels. The employee must start the attendance bot first." },
        { status: 502 },
      );
    }

    return NextResponse.json({
      success: true,
      staffId: target.id,
      staffName,
      eventType,
      channels,
      message: `QR code sent to ${staffName} via ${channels.join(" + ")}.`,
    });
  } catch (error) {
    console.error("[attendance/send-qr-telegram] POST failed:", error);
    return NextResponse.json(
      { error: "Failed to send the QR code." },
      { status: 500 },
    );
  }
}