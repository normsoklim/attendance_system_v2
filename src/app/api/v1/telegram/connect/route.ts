// src/app/api/v1/telegram/connect/route.ts
//
// Phase 1 — Telegram account connection.
//
//   GET    /api/v1/telegram/connect  -> current connection status for the user
//   POST   /api/v1/telegram/connect  -> generate a one-time deep link
//   DELETE /api/v1/telegram/connect  -> disconnect the user's Telegram account
//
// The actual linking happens when the employee opens the deep link, presses
// Start, and Telegram sends "/start <token>" to the webhook, which validates
// the token and stores the chat id (see src/app/api/v1/telegram/webhook).

import { NextResponse } from "next/server";
import { prisma } from "@/server/database/prisma";
import { getSessionUserId } from "@/server/modules/auth/session";
import {
  createTelegramLinkToken,
  getTelegramReminderBotUsername,
} from "@/server/modules/auth/telegramLink";

export const dynamic = "force-dynamic";

/** GET — connection status for the current user. */
export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ message: "Not authenticated." }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      telegramId: true,
      telegramChatId: true,
      telegramUsername: true,
      telegramLinkedAt: true,
      telegramReviewNeeded: true,
      telegramRemindersEnabled: true,
    },
  });

  if (!user) {
    return NextResponse.json({ message: "User not found." }, { status: 404 });
  }

  // Connected = reminders are enabled AND we have a chat id to reach them.
  const connected = user.telegramRemindersEnabled && Boolean(user.telegramChatId || user.telegramId);

  return NextResponse.json({
    connected,
    chatId: user.telegramChatId,
    username: user.telegramUsername,
    linkedAt: user.telegramLinkedAt,
    reviewNeeded: user.telegramReviewNeeded,
    remindersEnabled: user.telegramRemindersEnabled,
    botUsername: getTelegramReminderBotUsername() || null,
  });
}

/** POST — generate a fresh one-time deep link. */
export async function POST() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ message: "Not authenticated." }, { status: 401 });
  }

  const result = await createTelegramLinkToken(userId);
  if (result.ok === false) {
    return NextResponse.json({ message: result.error }, { status: 400 });
  }

  return NextResponse.json({
    deepLink: result.deepLink,
    token: result.token,
    expiresAt: result.expiresAt,
  });
}

/** DELETE — disconnect the user's Telegram account. */
export async function DELETE() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ message: "Not authenticated." }, { status: 401 });
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      telegramChatId: null,
      telegramUsername: null,
      telegramLinkedAt: null,
      telegramReviewNeeded: false,
      // Master switch off so the scheduler stops sending reminders even if a
      // telegramId remains from "Login with Telegram".
      telegramRemindersEnabled: false,
    },
  });

  // Invalidate any outstanding link tokens too.
  await prisma.telegramLinkToken.updateMany({
    where: { userId, used: false },
    data: { used: true },
  });

  return NextResponse.json({ connected: false });
}