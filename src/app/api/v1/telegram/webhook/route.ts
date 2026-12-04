// src/app/api/v1/telegram/webhook/route.ts
//
// Receives Telegram callback queries produced by the inline Approve / Reject
// buttons attached to leave-request and correction notifications.
//
//   perm:<approve|reject>:<leaveRequestId>   -> permission bot
//   corr:<approve|reject>:<correctionId>      -> correction bot
//
// Each notification type is delivered by its own bot (TELEGRAM_PERMISSION_BOT_*
// / TELEGRAM_CORRECTION_BOT_*), so all three bots can share this single webhook
// endpoint. A button tap is only honoured when it originates from the chat that
// the corresponding bot posts to, and the request is also verified with
// TELEGRAM_WEBHOOK_SECRET.

import { prisma } from "@/server/database/prisma";
import { dateOnly, toClientLeaveType, toPrismaLeaveStatus } from "@/server/modules/permissions/permissionData";
import { applyCorrection } from "@/server/modules/attendance-corrections/applyCorrection";
import { buildCorrectionMessage, buildPermissionMessage } from "@/server/integrations/telegram/telegram.message";
import {
  answerTelegramCallback,
  editTelegramMessage,
  resolveTelegramBot,
  sendTelegramDirectMessage,
  type TelegramBot,
} from "@/server/integrations/telegram/telegram.client";
import { consumeTelegramLinkToken } from "@/server/modules/auth/telegramLink";
import { recordTelegramAttendance } from "@/server/modules/attendance/telegram-attendance.service";
import type { PermissionStatus } from "@/shared/types";

export const dynamic = "force-dynamic";

type TelegramUser = { id: number; first_name?: string; last_name?: string; username?: string };

type TelegramCallbackQuery = {
  id: string;
  from: TelegramUser;
  message?: { chat: { id: number }; message_id: number };
  data?: string;
};

type TelegramMessage = {
  chat: { id: number; type?: string };
  from?: TelegramUser;
  text?: string;
  message_id: number;
};

type TelegramUpdate = {
  callback_query?: TelegramCallbackQuery;
  message?: TelegramMessage;
};

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function actorLabel(from: TelegramUser) {
  return [from.first_name, from.last_name].filter(Boolean).join(" ") || from.username || "Boss/HR";
}

const timeFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Phnom_Penh",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Phnom_Penh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Handle a `/start <token>` deep-link message (Phase 1 — account connection).
 *
 * When an employee opens the connection deep link and presses Start, Telegram
 * sends "/start <token>" to this webhook. We validate the one-time token, store
 * the Telegram user id + private chat id on the matching user, and confirm back
 * to the employee.
 */
async function handleStartMessage(message: TelegramMessage) {
  const text = (message.text || "").trim();
  const chatId = String(message.chat.id);
  const from = message.from;

  // Parse "/start <token>" (also tolerate "/start@BotName <token>").
  const match = /^\/start(?:@\w+)?\s+(\S+)/.exec(text);
  if (!match) {
    await sendTelegramDirectMessage(
      "reminder",
      chatId,
      "👋 Welcome to the Attendance reminder bot.\n\n" +
        "To receive attendance reminders, open Attendance → Profile → Telegram " +
        "Notifications and click “Connect Telegram”, then press Start on the link.",
    );
    return;
  }

  const token = match[1];
  const result = await consumeTelegramLinkToken(token);

  if (!result.ok) {
    await sendTelegramDirectMessage(
      "reminder",
      chatId,
      `⚠️ Could not connect: ${(result as { error: string }).error}\n\nPlease generate a new link in FaceAttend and try again.`,
    );
    return;
  }

  // Store the Telegram identity + private chat id on the user.
  await prisma.user.update({
    where: { id: result.userId },
    data: {
      telegramId: from ? String(from.id) : undefined,
      telegramChatId: chatId,
      telegramUsername: from?.username || null,
      telegramLinkedAt: new Date(),
      telegramReviewNeeded: false,
      telegramRemindersEnabled: true,
    },
  });

  const name = [from?.first_name, from?.last_name].filter(Boolean).join(" ") || "there";
  await sendTelegramDirectMessage(
    "reminder",
    chatId,
    `✅ Telegram connected!\n\nHi ${name}, your Attendance account is now linked. ` +
      "You will receive private reminders here when you miss a check-in or check-out.",
  );
}

/** Handle a leave-request (perm:) button tap. */
async function handlePermission(
  bot: TelegramBot,
  callback: TelegramCallbackQuery,
  action: "approve" | "reject",
  id: string,
) {
  const status: PermissionStatus = action === "approve" ? "approved" : "rejected";

  const existing = await prisma.leaveRequest.findUnique({ where: { id } });
  if (!existing) return answerTelegramCallback(bot, callback.id, "Request not found.");
  if (existing.status !== "PENDING") return answerTelegramCallback(bot, callback.id, "This request was already reviewed.");

  const actorName = actorLabel(callback.from);
  const reviewed = await prisma.leaveRequest.update({
    where: { id },
    data: {
      status: toPrismaLeaveStatus(status),
      reviewedBy: actorName,
      reviewedAt: new Date(),
      readAt: existing.readAt || new Date(),
    },
    include: { user: { include: { profile: true } } },
  });

  await answerTelegramCallback(bot, callback.id, status === "approved" ? "Approved ✅" : "Rejected ⛔️");

  if (callback.message) {
    const text = buildPermissionMessage({
      id,
      staffName: reviewed.user.profile?.name || reviewed.user.name,
      leaveType: toClientLeaveType(reviewed.type),
      days: reviewed.days,
      fromDate: dateOnly(reviewed.startDate),
      toDate: dateOnly(reviewed.endDate),
      returnDate: reviewed.returnDate ? dateOnly(reviewed.returnDate) : undefined,
      reason: reviewed.reason,
      status,
      reviewedBy: actorName,
    });
    await editTelegramMessage(bot, String(callback.message.chat.id), callback.message.message_id, text);
  }
}

/** Handle a correction (corr:) button tap. */
async function handleCorrection(
  bot: TelegramBot,
  callback: TelegramCallbackQuery,
  action: "approve" | "reject",
  id: string,
) {
  const status = action === "approve" ? "approved" : "rejected";

  const existing = await prisma.$queryRaw<Array<{ status: string }>>`
    SELECT status FROM "AttendanceCorrection" WHERE id = ${id} LIMIT 1
  `;
  if (!existing[0]) return answerTelegramCallback(bot, callback.id, "Request not found.");
  if (existing[0].status !== "PENDING") return answerTelegramCallback(bot, callback.id, "This request was already reviewed.");

  const actorName = actorLabel(callback.from);

  // Approving applies the correction to the Attendance table first.
  if (status === "approved") {
    const applied = await applyCorrection({ id, actorName });
    if (applied) return answerTelegramCallback(bot, callback.id, applied.error);
  }

  await prisma.$executeRaw`
    UPDATE "AttendanceCorrection"
    SET
      status = ${status.toUpperCase()}::"CorrectionStatus",
      "reviewedBy" = ${actorName},
      "reviewedAt" = NOW(),
      "updatedAt" = NOW()
    WHERE id = ${id}
  `;

  await answerTelegramCallback(bot, callback.id, status === "approved" ? "Approved ✅" : "Rejected ⛔️");

  if (callback.message) {
    const rows = await prisma.$queryRaw<Array<{
      date: Date;
      requestedCheckIn: Date | null;
      requestedLunchOut: Date | null;
      requestedAfternoonIn: Date | null;
      requestedCheckOut: Date | null;
      reason: string;
      staffName: string | null;
      userName: string | null;
    }>>`
      SELECT c.date, c."requestedCheckIn", c."requestedLunchOut", c."requestedAfternoonIn", c."requestedCheckOut", c.reason,
             p.name AS "staffName", u.name AS "userName"
      FROM "AttendanceCorrection" c
      JOIN "User" u ON u.id = c."userId"
      LEFT JOIN "Profile" p ON p."userId" = c."userId"
      WHERE c.id = ${id}
      LIMIT 1
    `;
    const row = rows[0];
    if (row) {
      const text = buildCorrectionMessage({
        staffName: row.staffName || row.userName || "Staff",
        date: dateFmt.format(row.date),
        requestedCheckIn: row.requestedCheckIn ? timeFmt.format(row.requestedCheckIn) : undefined,
        requestedLunchOut: row.requestedLunchOut ? timeFmt.format(row.requestedLunchOut) : undefined,
        requestedAfternoonIn: row.requestedAfternoonIn ? timeFmt.format(row.requestedAfternoonIn) : undefined,
        requestedCheckOut: row.requestedCheckOut ? timeFmt.format(row.requestedCheckOut) : undefined,
        reason: row.reason,
        status,
        reviewedBy: actorName,
      });
      await editTelegramMessage(bot, String(callback.message.chat.id), callback.message.message_id, text);
    }
  }
}

/**
 * Handle an attendance (att:) button tap from a check-in / check-out reminder.
 *
 * The callback data is `att:<check-in|check-out>:<userId>`. The tap is only
 * honoured when it comes from the chat that the reminder was delivered to (the
 * employee's own private chat), so a forwarded message cannot be used to record
 * attendance for someone else.
 */
async function handleTelegramAttendance(
  callback: TelegramCallbackQuery,
  intent: "check-in" | "check-out",
  userId: string,
) {
  const bot: TelegramBot = "reminder";

  // Resolve the employee and confirm this tap came from their own linked chat.
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, telegramChatId: true, telegramId: true },
  });

  if (!user) {
    await answerTelegramCallback(bot, callback.id, "Account not found.");
    return;
  }

  const tapChatId = callback.message ? String(callback.message.chat.id) : "";
  const expectedChatId = user.telegramChatId || user.telegramId || "";
  if (!tapChatId || tapChatId !== expectedChatId) {
    await answerTelegramCallback(bot, callback.id, "Not authorised.");
    return;
  }

  const result = await recordTelegramAttendance({ employeeId: userId, intent });

  const answerText = result.success
    ? result.message
    : result.message;
  await answerTelegramCallback(bot, callback.id, answerText);

  // Replace the reminder card with the outcome and drop the button.
  if (callback.message) {
    const header = result.success
      ? `✅ <b>Attendance recorded</b>`
      : `⚠️ <b>Not recorded</b>`;
    const body = escapeTelegramHtml(result.message);
    await editTelegramMessage(
      bot,
      String(callback.message.chat.id),
      callback.message.message_id,
      `${header}\n<blockquote>${body}</blockquote>`,
    );
  }
}

/** Minimal HTML escaping for values interpolated into Telegram HTML messages. */
function escapeTelegramHtml(value: string): string {
  return value
    .replace(/&/g, "&")
    .replace(/</g, "<")
    .replace(/>/g, ">");
}

/**
 * Health / registration check. Open this URL in a browser to confirm the
 * webhook is reachable and to see whether each bot has a webhook registered.
 */
export async function GET() {
  const bots: TelegramBot[] = ["attendance", "correction", "permission", "reminder"];
  const webhookInfo: Record<string, unknown> = {};

  await Promise.all(
    bots.map(async (bot) => {
      const resolved = resolveTelegramBot(bot);
      if (!resolved) {
        webhookInfo[bot] = "not configured";
        return;
      }
      try {
        const res = await fetch(`https://api.telegram.org/bot${resolved.token}/getWebhookInfo`, {
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });
        webhookInfo[bot] = await res.json();
      } catch {
        webhookInfo[bot] = "unavailable";
      }
    }),
  );

  return jsonResponse({
    ok: true,
    endpoint: "/api/v1/telegram/webhook",
    secretConfigured: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET),
    webhookInfo,
  });
}

export async function POST(request: Request) {
  // Verify the request really comes from Telegram.
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (secret) {
    const header = request.headers.get("x-telegram-bot-api-secret-token");
    if (header !== secret) return jsonResponse({ ok: false }, 401);
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return jsonResponse({ ok: false }, 400);
  }

  // Phase 1 — handle the /start <token> deep-link connection message.
  if (update.message) {
    try {
      await handleStartMessage(update.message);
    } catch (error) {
      console.error("[telegram-webhook] failed to handle start message:", error);
    }
    return jsonResponse({ ok: true });
  }

  const callback = update.callback_query;
  if (!callback?.data) return jsonResponse({ ok: true });

  const [scope, action, id] = callback.data.split(":");

  // Attendance reminder button: att:<check-in|check-out>:<userId>
  if (scope === "att") {
    try {
      if (!id || (action !== "check-in" && action !== "check-out")) {
        await answerTelegramCallback("reminder", callback.id, "Unknown action.");
        return jsonResponse({ ok: true });
      }
      await handleTelegramAttendance(callback, action, id);
      return jsonResponse({ ok: true });
    } catch (error) {
      console.error("[telegram-webhook] failed to process attendance callback:", error);
      await answerTelegramCallback("reminder", callback.id, "Failed to record attendance.");
      return jsonResponse({ ok: true });
    }
  }

  if (!id || (action !== "approve" && action !== "reject") || (scope !== "perm" && scope !== "corr")) {
    await answerTelegramCallback("attendance", callback.id, "Unknown action.");
    return jsonResponse({ ok: true });
  }

  // Map the callback scope to the bot that owns it.
  const bot: TelegramBot = scope === "perm" ? "permission" : "correction";

  // Only taps from the bot's configured notification chat are honoured.
  const resolved = resolveTelegramBot(bot);
  if (resolved && callback.message && String(callback.message.chat.id) !== resolved.chatId) {
    await answerTelegramCallback(bot, callback.id, "Not authorised.");
    return jsonResponse({ ok: true });
  }

  try {
    if (scope === "perm") {
      await handlePermission(bot, callback, action, id);
    } else {
      await handleCorrection(bot, callback, action, id);
    }
    return jsonResponse({ ok: true });
  } catch (error) {
    console.error("[telegram-webhook] failed to process callback:", error);
    await answerTelegramCallback(bot, callback.id, "Failed to update the request.");
    return jsonResponse({ ok: true });
  }
}