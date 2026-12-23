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
  ReminderChannel,
  ReminderStatus,
  RoleName,
  WorkSchedule,
} from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { sendAttendanceReminderEmail } from "@/server/modules/auth/emailService";
import {
  sendAttendanceQrTelegram,
  sendTelegramMessage,
} from "@/server/integrations/telegram";
import { sendAttendanceReminderTeams } from "@/server/integrations/teams";
import { activeReminderChannels } from "@/server/modules/notifications/notification-preferences";
import { deliverReminder } from "@/server/modules/notifications/delivery.service";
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
import { resolveEffectiveWorkSchedule } from "@/server/modules/attendance/effectiveWorkSchedule";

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
      profile: {
        select: { workSchedule: true },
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
    // then a non-NORMAL per-day attendance schedule, then the profile default
    // (e.g. an intern's half-day morning/afternoon schedule).
    const effectiveSchedule: WorkSchedule = resolveEffectiveWorkSchedule({
      approvedRequest: user.workScheduleRequests[0]?.schedule,
      attendanceSchedule: attendance?.workSchedule,
      profileSchedule: user.profile?.workSchedule,
    });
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
    // 13:30, end-of-day from 17:00. Follow-up cron runs re-check the same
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
      [AttendanceEventType.AFTERNOON_IN]: 13 * 60 + 30, // 01:30 PM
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

    // Channels that already reached this employee today, per event. Only SENT
    // and DELIVERED rows count: a FAILED row must stay retryable, which is what
    // makes "retry Email only" possible without re-sending Telegram or Teams.
    const deliveredByEvent = new Map<AttendanceEventType, Set<ReminderChannel>>();
    for (const row of user.attendanceReminders) {
      if (
        row.status !== ReminderStatus.SENT &&
        row.status !== ReminderStatus.DELIVERED
      ) {
        continue;
      }
      const set = deliveredByEvent.get(row.eventType) ?? new Set<ReminderChannel>();
      set.add(row.channel);
      deliveredByEvent.set(row.eventType, set);
    }

    // Which channels this employee should be reminded on. A channel is used
    // only when it is BOTH enabled in the employee's preferences AND reachable
    // (email on file, Telegram chat linked, Teams conversation linked).
    const activeChannels = activeReminderChannels(user);

    // Nobody can be reached — report to Admin/HR instead of silently dropping
    // the reminder.
    if (activeChannels.length === 0) {
      unlinked.push(user.name);
      continue;
    }

    // The private Telegram chat id (set at connection time, falling back to the
    // linked numeric Telegram id for older accounts).
    const telegramChatId = user.telegramChatId || user.telegramId;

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

      const alreadyDelivered =
        deliveredByEvent.get(entry.eventType) ?? new Set<ReminderChannel>();

      // Each channel is an independent job with its own ledger row, so a
      // failure on one never blocks or re-sends the others.
      for (const channel of activeChannels) {
        if (alreadyDelivered.has(channel)) continue;

        const result = await deliverReminder({
          userId: user.id,
          workDate,
          eventType: entry.eventType,
          channel,
          send: async () => {
            switch (channel) {
              // --- Email (Gmail) reminder, with the QR inline ---
              case ReminderChannel.EMAIL: {
                if (!user.email) return false;
                const emailResult = await sendAttendanceReminderEmail({
                  to: user.email,
                  staffName: user.name,
                  eventTypeLabel: label,
                  date: prettyDate,
                  appUrl,
                  qrPng,
                });
                return emailResult.success;
              }

              // --- Telegram: the scannable QR image AND the one-tap button in
              // a single card, so the employee can scan or tap. ---
              case ReminderChannel.TELEGRAM: {
                if (!telegramChatId) return false;
                return sendAttendanceQrTelegram({
                  chatId: telegramChatId,
                  staffName: user.name,
                  eventTypeLabel: label,
                  qrPng,
                  appUrl,
                  userId: user.id,
                  intent,
                });
              }

              // --- Microsoft Teams: Adaptive Card with a one-tap button. The
              // QR image is not attached; the employee taps or opens the app. ---
              case ReminderChannel.TEAMS: {
                if (!user.teamsConversationId || !user.teamsServiceUrl) {
                  return false;
                }
                return sendAttendanceReminderTeams({
                  conversationId: user.teamsConversationId,
                  serviceUrl: user.teamsServiceUrl,
                  staffName: user.name,
                  eventTypeLabel: label,
                  date: prettyDate,
                  appUrl,
                  userId: user.id,
                  intent,
                });
              }

              default:
                return false;
            }
          },
        });

        if (result.delivered) {
          channels.push(channel.toLowerCase());
          continue;
        }

        // A real attempt that failed (blocked bot / stale conversation
        // reference) flags the connection for admin review. A skipped job
        // (already delivered, in flight, out of attempts) is not a failure.
        if (result.attempted) {
          if (channel === ReminderChannel.TELEGRAM) {
            await prisma.user
              .update({
                where: { id: user.id },
                data: { telegramReviewNeeded: true },
              })
              .catch(() => {});
          } else if (channel === ReminderChannel.TEAMS) {
            await prisma.user
              .update({
                where: { id: user.id },
                data: { teamsReviewNeeded: true },
              })
              .catch(() => {});
          }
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