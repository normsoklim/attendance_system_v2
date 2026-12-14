// src/app/api/v1/attendance/missed-reminder/route.ts
// Automatic "you forgot to check in / check out" reminders.
// This endpoint is meant to be called by a cron scheduler (Vercel Cron, an
// external cron service, a systemd timer, ...). It looks at every active staff
// member's attendance for the current Phnom Penh work date, finds the required
// events whose deadline has already passed without a record, and pushes a
// reminder to that staff member's email (Gmail) and Telegram (direct message).
//
// Each (user, day, event, channel) reminder is logged in AttendanceReminderLog
// so the same person is never reminded twice for the same missed event, no
// matter how often the cron fires.
//
// Phase 2 detection uses the employee's effective work schedule (including any
// approved WorkScheduleRequest for the day), employment status, approved leave,
// holidays and the configured grace periods.
//
// Phase 4 reliability:
//   - Employees without Telegram are reported to Admin/HR (attendance bot chat).
//   - A failed Telegram delivery marks the connection for review.
//
// Auth: send header  Authorization: Bearer <CRON_SECRET>.  When CRON_SECRET is
// unset the endpoint is open (dev mode), matching the absent-detection route.

import { NextResponse } from "next/server";
import QRCode from "qrcode";
import {
  AttendanceEventType,
  AttendanceStatus,
  RoleName,
  WorkSchedule,
} from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { sendAttendanceReminderEmail } from "@/server/modules/auth/emailService";
import {
  sendAttendanceQrTelegram,
  sendTelegramMessage,
} from "@/server/integrations/telegram";
import {
  isTeamsEnabled,
  sendAttendanceReminderTeams,
} from "@/server/integrations/teams";
import { isKhmerNonWorkingHoliday } from "@/server/modules/attendance/utils/attendanceData";
import {
  getOrCreatePermanentCheckInCheckOutTokens,
  getTokenCategory,
} from "@/server/modules/attendance/attendance-token.service";
import { buildAttendanceScanUrl } from "@/features/attendance/utils/scan-url";
import {
  computeEventStatuses,
  EVENT_LABELS,
  type AttendanceEventStatusEntry,
} from "@/server/modules/attendance/utils/attendanceSchedule";
import {
  formatPhnomPenhDate,
  getPhnomPenhDateString,
  getPhnomPenhMinutes,
} from "@/server/modules/attendance/utils/phnomPenhTime";
import type { AttendanceScheduleTimes } from "@/server/modules/attendance/utils/attendanceAction";

export const dynamic = "force-dynamic";

/** Verify the cron request is authorized (same scheme as absent-detection). */
function verifyCronAuth(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return true; // Dev mode: no secret configured.
  const authHeader = request.headers.get("authorization");
  return authHeader === `Bearer ${cronSecret}`;
}

function getPhnomPenhWeekday(): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    weekday: "long",
  }).format(new Date());
}

function isWorkingDay(weekday: string, workingDays: string): boolean {
  const dayMap: Record<string, number> = {
    Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 0,
  };
  const dayNumber = dayMap[weekday] ?? 0;
  const days = workingDays.split(",").map(Number);
  return days.includes(dayNumber);
}

/** Only these employment statuses should ever be reminded. */
const REMINDABLE_STATUSES = new Set(["active"]);

/**
 * The reminder window, in minutes since midnight (Asia/Phnom_Penh).
 *
 * Reminders are only ever sent between **08:00 and 20:00**. A cron tick that
 * lands outside this window is a no-op, so an early or late scheduler run can
 * never wake anyone up, and a stale reminder is never delivered after hours.
 * The window is inclusive of both ends.
 */
const REMINDER_WINDOW = {
  start: 8 * 60, // 08:00
  end: 20 * 60, // 20:00
} as const;

/** Human-readable form of {@link REMINDER_WINDOW}, used in skip messages. */
const REMINDER_WINDOW_LABEL = "08:00–20:00";

/**
 * Attendance statuses for which the employee should NOT be reminded today:
 *   - JOINED_EVENT : the employee is attending an event, not working.
 *   - DAY_OFF      : a halted / non-working day for this employee.
 * These are per-day statuses stored on the Attendance record.
 */
const NON_REMINDABLE_ATTENDANCE_STATUSES = new Set<AttendanceStatus>([
  AttendanceStatus.JOINED_EVENT,
  AttendanceStatus.DAY_OFF,
]);

async function runReminders() {
  const currentDate = getPhnomPenhDateString();
  const workDate = new Date(`${currentDate}T00:00:00+07:00`);
  const weekday = getPhnomPenhWeekday();
  const prettyDate = formatPhnomPenhDate(new Date());
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  // Reminders only run inside the 08:00–20:00 window. Checked before any
  // database work so an out-of-hours cron tick costs nothing.
  const nowMinutes = getPhnomPenhMinutes();
  if (nowMinutes < REMINDER_WINDOW.start || nowMinutes > REMINDER_WINDOW.end) {
    return {
      message: `Outside the reminder window (${REMINDER_WINDOW_LABEL}). Skipping.`,
      reminded: 0,
    };
  }

  const schedule = await prisma.companySchedule.findFirst({
    where: { isActive: true },
  });

  if (!schedule) {
    return { message: "No active company schedule configured.", reminded: 0 };
  }

  if (!isWorkingDay(weekday, schedule.workingDays)) {
    return { message: `${weekday} is not a working day. Skipping.`, reminded: 0 };
  }

  const holiday = isKhmerNonWorkingHoliday(currentDate);
  if (holiday) {
    return {
      message: `${holiday.nameEn || holiday.nameKm} is a holiday. Skipping.`,
      reminded: 0,
    };
  }

  const scheduleTimes: AttendanceScheduleTimes = {
    earlyCheckInStartTime: (schedule as unknown as { earlyCheckInStartTime: string }).earlyCheckInStartTime,
    morningCheckInTime: schedule.morningCheckInTime,
    lunchCheckOutTime: schedule.lunchCheckOutTime,
    afternoonCheckInTime: schedule.afternoonCheckInTime,
    endOfDayCheckOutTime: schedule.endOfDayCheckOutTime,
  };

  // The two permanent QR tokens, used to render the check-in / check-out QR
  // image that is auto-sent to the employee's Telegram when they miss an event.
  const { checkIn, checkOut } =
    await getOrCreatePermanentCheckInCheckOutTokens();

  // Active employees who should be reminded (mirrors absent-detection roles).
  const staffRoleNames = [RoleName.STAFF, RoleName.HR, RoleName.NOT_YET_ROLE];

  const users = await prisma.user.findMany({
    where: {
      userRoles: { some: { role: { name: { in: staffRoleNames } } } },
    },
    include: {
      attendances: {
        where: { workDate },
        include: { events: true },
      },
      leaveRequests: {
        where: {
          status: "APPROVED",
          startDate: { lte: new Date(`${currentDate}T23:59:59+07:00`) },
          endDate: { gte: workDate },
        },
      },
      workScheduleRequests: {
        where: { workDate, status: "APPROVED" },
      },
      attendanceReminders: {
        where: { workDate },
      },
    },
  });

  let reminded = 0;
  const details: Array<{
    userId: string;
    name: string;
    event: AttendanceEventType;
    channels: string[];
  }> = [];

  // Employees who missed an event but have no Telegram connection — reported to
  // Admin/HR in a single summary message at the end of the run.
  const unlinked: string[] = [];

  for (const user of users) {
    // Skip anyone who is not an active employee (resigned, terminated, ...).
    if (!REMINDABLE_STATUSES.has(user.status)) continue;

    // Skip staff on approved leave for the day.
    if (user.leaveRequests.length > 0) continue;

    const attendance = user.attendances[0];

    // Skip staff whose attendance for today is a "joined event" or a halted /
    // day-off status — they are not expected to work and must not be reminded.
    if (
      attendance &&
      NON_REMINDABLE_ATTENDANCE_STATUSES.has(attendance.status)
    ) {
      continue;
    }

    // Effective work schedule: an approved WorkScheduleRequest for today wins,
    // otherwise fall back to the schedule stored on the attendance record.
    const effectiveSchedule: WorkSchedule =
      user.workScheduleRequests[0]?.schedule ??
      attendance?.workSchedule ??
      WorkSchedule.NORMAL;
    const recordedEventTypes = (attendance?.events ?? []).map((e) => e.eventType);

    // Which required events should be reminded right now.
    const statuses: AttendanceEventStatusEntry[] = computeEventStatuses({
      workSchedule: effectiveSchedule,
      recordedEventTypes,
      schedule: scheduleTimes,
    });
    // Fixed reminder start times (minutes since midnight, Phnom Penh) for events
    // that should be reminded during their window rather than only after the
    // deadline. The API distinguishes reminder types purely by the current
    // Cambodia time — morning from 08:15, lunch from 12:00, afternoon from
    // 13:00, end-of-day from 17:00. Follow-up cron runs re-check the same
    // windows; the per-event/per-channel log below keeps every run idempotent
    // (at most one reminder per event per channel/day).
    //
    // The morning nudge starts at 08:15, not 08:00, because 08:00 is the
    // scheduled start: an employee who scans at 08:00-08:14 is on time and must
    // not be told they forgot. 08:15 is also the `lateAfter` threshold, so the
    // reminder and the late rule fire together.
    const REMINDER_START_MINUTES: Partial<Record<AttendanceEventType, number>> = {
      [AttendanceEventType.MORNING_IN]: 8 * 60 + 15, // 08:15 AM
      [AttendanceEventType.LUNCH_OUT]: 12 * 60, // 12:00 PM
      [AttendanceEventType.AFTERNOON_IN]: 13 * 60, // 01:00 PM
      [AttendanceEventType.END_OF_DAY_OUT]: 17 * 60, // 05:00 PM
    };

    const remindable = statuses.filter((s) => {
      if (!s.required || s.status === "COMPLETED") return false;
      // Events with a configured reminder start: nudge from that time onward so a
      // staff member who has not scanned in yet is reminded early.
      const reminderStart = REMINDER_START_MINUTES[s.eventType];
      if (reminderStart !== undefined) {
        return nowMinutes >= reminderStart;
      }
      // All other events: remind only once their deadline has passed (MISSED).
      return s.status === "MISSED";
    });
    if (remindable.length === 0) continue;

    // Reminders already sent for this user today, keyed by event+channel. This
    // is the ONLY deduplication we need: it is per-event, so each of the four
    // events (morning check-in, lunch check-out, afternoon check-in, end-of-day
    // check-out) can be reminded at most once per channel per day, while still
    // allowing every missed event to be reminded.
    const alreadySent = new Set(
      user.attendanceReminders.map((r) => `${r.eventType}:${r.channel}`),
    );

    // Resolve the private Telegram chat id (chat id set at connection time,
    // falling back to the linked numeric Telegram id for older accounts).
    // Reminders are skipped entirely when the employee has disconnected.
    const telegramChatId = user.telegramChatId || user.telegramId;
    const hasTelegram = user.telegramRemindersEnabled && Boolean(telegramChatId);

    // Microsoft Teams 1:1 reminders use the Bot Framework conversation id +
    // service URL captured when the employee connected the Teams bot.
    const hasTeams =
      isTeamsEnabled() &&
      user.teamsRemindersEnabled &&
      Boolean(user.teamsConversationId && user.teamsServiceUrl);

    if (!hasTelegram && !hasTeams) {
      unlinked.push(user.name);
    }

    for (const entry of remindable) {
      const channels: string[] = [];
      const label = EVENT_LABELS[entry.eventType];
      // Check-in events (morning / afternoon) map to "check-in", the rest to
      // "check-out". Used by both the Telegram and Teams one-tap button.
      const intent: "check-in" | "check-out" =
        entry.eventType === AttendanceEventType.MORNING_IN ||
        entry.eventType === AttendanceEventType.AFTERNOON_IN
          ? "check-in"
          : "check-out";

      // Render the QR that matches the missed event's category, so both the
      // email and the Telegram reminder can include the scannable code. The same
      // check-in (or check-out) QR is reused for both events in a category; the
      // backend resolves the exact event from the scan time.
      const category = getTokenCategory(entry.eventType);
      const token = category === "check-in" ? checkIn : checkOut;

      const scanUrl = buildAttendanceScanUrl(token.token, token.category);
      const qrPng = await QRCode.toBuffer(scanUrl, {
        width: 600,
        margin: 2,
        color: { dark: "#0f1e1a", light: "#FFFFFF" },
      });

      // --- Email (Gmail) reminder (with the QR inline) ---
      if (user.email && !alreadySent.has(`${entry.eventType}:EMAIL`)) {
        const result = await sendAttendanceReminderEmail({
          to: user.email,
          staffName: user.name,
          eventTypeLabel: label,
          date: prettyDate,
          appUrl,
          qrPng,
        });
        if (result.success) {
          channels.push("email");
          await prisma.attendanceReminderLog
            .create({
              data: {
                userId: user.id,
                workDate,
                eventType: entry.eventType,
                channel: "EMAIL",
              },
            })
            .catch(() => {}); // unique race: ignore
        }
      }

      // --- Telegram direct message reminder (text + the check-in / check-out QR) ---
      // The employee gets a clear reminder message AND the scannable QR image,
      // auto-sent to their own Telegram chat so they can check in / out from
      // their phone. Delivery is all-or-nothing per event: the QR is only sent
      // when the text reminder was accepted, and the run is logged once.
      if (hasTelegram && !alreadySent.has(`${entry.eventType}:TELEGRAM`)) {
        // Single message: the scannable QR image AND the one-tap Check in / out
        // button together, so the employee can either scan or tap in the same card.
        const ok = await sendAttendanceQrTelegram({
          chatId: telegramChatId as string,
          staffName: user.name,
          eventTypeLabel: label,
          qrPng,
          appUrl,
          userId: user.id,
          intent,
        });

        if (ok) {
          channels.push("telegram");
          await prisma.attendanceReminderLog
            .create({
              data: {
                userId: user.id,
                workDate,
                eventType: entry.eventType,
                channel: "TELEGRAM",
              },
            })
            .catch(() => {}); // unique race: ignore
        } else {
          // Delivery failed (blocked bot / invalid chat id). Flag the
          // connection for admin review so it is not silently ignored.
          await prisma.user
            .update({
              where: { id: user.id },
              data: { telegramReviewNeeded: true },
            })
            .catch(() => {});
        }
      }

      // --- Microsoft Teams direct message reminder (Adaptive Card) ---
      // Teams receives the same reminder with a one-tap Check in / Check out
      // button. Unlike Telegram, the QR image is not attached: the employee
      // records the event with the card button or opens the app.
      if (hasTeams && !alreadySent.has(`${entry.eventType}:TEAMS`)) {
        const ok = await sendAttendanceReminderTeams({
          conversationId: user.teamsConversationId as string,
          serviceUrl: user.teamsServiceUrl as string,
          staffName: user.name,
          eventTypeLabel: label,
          date: prettyDate,
          appUrl,
          userId: user.id,
          intent,
        });

        if (ok) {
          channels.push("teams");
          await prisma.attendanceReminderLog
            .create({
              data: {
                userId: user.id,
                workDate,
                eventType: entry.eventType,
                channel: "TEAMS",
              },
            })
            .catch(() => {}); // unique race: ignore
        } else {
          // Delivery failed (bot removed / stale conversation reference). Flag
          // the connection so an admin can review it.
          await prisma.user
            .update({
              where: { id: user.id },
              data: { teamsReviewNeeded: true },
            })
            .catch(() => {});
        }
      }

      if (channels.length > 0) {
        reminded++;
        details.push({ userId: user.id, name: user.name, event: entry.eventType, channels });
      }
    }
  }

  // Phase 4 — report unlinked employees to Admin/HR via the reminder bot's
  // office chat (best-effort; never fails the run). This is the management view
  // of every employee who forgot an event and could not be reached because they
  // have not connected Telegram or Microsoft Teams yet.
  if (unlinked.length > 0) {
    const uniqueNames = Array.from(new Set(unlinked));
    const lines = [
      `⚠️ <b>Attendance reminders not delivered</b>`,
      `<blockquote>${uniqueNames
        .map((n) => `👤 ${n} — Telegram/Teams: not connected`)
        .join("\n")}</blockquote>`,
      `These employees missed an attendance event but have not connected Telegram or Microsoft Teams.`,
    ];
    try {
      await sendTelegramMessage("reminder", lines.join("\n"), { silent: true });
    } catch {
      // ignore — admin reporting is best-effort
    }
  }

  return {
    message: "Missed check-in / check-out reminders processed.",
    date: currentDate,
    weekday,
    reminded,
    unlinked: unlinked.length,
    details,
  };
}

export async function GET(request: Request) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const result = await runReminders();
    return NextResponse.json(result);
  } catch (error) {
    console.error("[missed-reminder] GET failed:", error);
    return NextResponse.json(
      { error: "Missed check-in / check-out reminder run failed." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  // Allow POST as well for cron services that use POST.
  return GET(request);
}