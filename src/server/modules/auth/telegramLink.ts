// src/server/modules/auth/telegramLink.ts
import "server-only";
import crypto from "crypto";
import { prisma } from "@/server/database/prisma";

/**
 * Phase 1 — Telegram account connection helpers.
 *
 * An employee connects their FaceAttend account to Telegram with a one-time
 * deep link:
 *
 *   https://t.me/<bot>?start=<token>
 *
 * The token is generated here, stored in `TelegramLinkToken`, and validated by
 * the Telegram webhook when the employee presses Start (`/start <token>`).
 *
 * Tokens are single-use and expire quickly (default 10 minutes) so a leaked
 * link cannot be replayed later.
 */

/** Default deep-link token lifetime. */
export const TELEGRAM_LINK_TTL_MINUTES = 10;

/**
 * The bot username the deep link points at (the dedicated reminder bot).
 *
 * The 1:1 check-in / check-out reminders are sent with the reminder bot
 * (TELEGRAM_REMINDER_TOKEN), so the connection link must target THAT bot —
 * pressing Start here is what lets Telegram deliver reminders to the employee.
 */
export function getTelegramReminderBotUsername(): string {
  return (
    process.env.TELEGRAM_REMINDER_USERNAME ||
    process.env.TELEGRAM_ATTENDANCE_BOT_USERNAME ||
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME ||
    ""
  ).replace(/^@/, "");
}

/** Generate a URL-safe, unguessable token. */
function generateToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export type CreateLinkResult =
  | { ok: true; token: string; deepLink: string; expiresAt: Date }
  | { ok: false; error: string };

/**
 * Create a fresh one-time link token for a user and return the Telegram deep
 * link. Any previous unused tokens for the user are invalidated first so only
 * the newest link works.
 */
export async function createTelegramLinkToken(
  userId: string,
): Promise<CreateLinkResult> {
  const botUsername = getTelegramReminderBotUsername();
  if (!botUsername) {
    return {
      ok: false,
      error:
        "Telegram reminders are not configured. Set TELEGRAM_ATTENDANCE_BOT_USERNAME.",
    };
  }

  const token = generateToken();
  const expiresAt = new Date(Date.now() + TELEGRAM_LINK_TTL_MINUTES * 60 * 1000);

  // Invalidate any outstanding tokens for this user.
  await prisma.telegramLinkToken.updateMany({
    where: { userId, used: false },
    data: { used: true },
  });

  await prisma.telegramLinkToken.create({
    data: { userId, token, expiresAt },
  });

  return {
    ok: true,
    token,
    deepLink: `https://t.me/${botUsername}?start=${token}`,
    expiresAt,
  };
}

export type ConsumeLinkResult =
  | { ok: true; userId: string }
  | { ok: false; error: string };

/**
 * Validate and consume a deep-link token presented via `/start <token>`.
 *
 * On success the token is marked used (single-use) and the owning userId is
 * returned so the caller can store the Telegram chat id on the user.
 */
export async function consumeTelegramLinkToken(
  token: string,
): Promise<ConsumeLinkResult> {
  const trimmed = token.trim();
  if (!trimmed) return { ok: false, error: "Missing token." };

  const record = await prisma.telegramLinkToken.findUnique({
    where: { token: trimmed },
  });

  if (!record) return { ok: false, error: "Invalid or unknown token." };
  if (record.used) return { ok: false, error: "This link has already been used." };
  if (record.expiresAt.getTime() < Date.now()) {
    return { ok: false, error: "This link has expired. Generate a new one." };
  }

  // Single-use: mark consumed before returning.
  await prisma.telegramLinkToken.update({
    where: { id: record.id },
    data: { used: true },
  });

  return { ok: true, userId: record.userId };
}