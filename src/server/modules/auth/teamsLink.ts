// src/server/modules/auth/teamsLink.ts
import "server-only";
import crypto from "crypto";
import { prisma } from "@/server/database/prisma";

/**
 * Microsoft Teams account connection helpers.
 *
 * The employee opens a deep link to the Teams bot with a one-time command
 * pre-filled (`/start <token>`), presses Send, and the Teams webhook validates
 * the token and stores the Bot Framework conversation reference on the user.
 *
 * Tokens are single-use and expire quickly so a leaked link cannot be replayed.
 */

export const TEAMS_LINK_TTL_MINUTES = 10;

export function getTeamsBotId(): string {
  return (process.env.MICROSOFT_APP_ID || "").trim();
}

/**
 * Deep link to the bot's personal chat. Teams supports prefilling the compose
 * box through the `message` parameter; the user still has to press Send.
 */
export function getTeamsBotChatDeepLink(token?: string): string | null {
  const botId = getTeamsBotId();
  if (!botId) return null;

  const base = `https://teams.microsoft.com/l/chat/0/0?users=28:${encodeURIComponent(botId)}`;
  if (!token) return base;
  return `${base}&message=${encodeURIComponent(`/start ${token}`)}`;
}

function generateToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export type CreateTeamsLinkResult =
  | { ok: true; token: string; deepLink: string; expiresAt: Date }
  | { ok: false; error: string };

export async function createTeamsLinkToken(
  userId: string,
): Promise<CreateTeamsLinkResult> {
  const botId = getTeamsBotId();
  if (!botId) {
    return {
      ok: false,
      error: "Microsoft Teams is not configured. Set MICROSOFT_APP_ID.",
    };
  }

  const token = generateToken();
  const expiresAt = new Date(Date.now() + TEAMS_LINK_TTL_MINUTES * 60 * 1000);

  // Invalidate any outstanding tokens for this user.
  await prisma.teamsLinkToken.updateMany({
    where: { userId, used: false },
    data: { used: true },
  });

  await prisma.teamsLinkToken.create({
    data: { userId, token, expiresAt },
  });

  return {
    ok: true,
    token,
    deepLink: getTeamsBotChatDeepLink(token) as string,
    expiresAt,
  };
}

export type ConsumeTeamsLinkResult =
  | { ok: true; userId: string }
  | { ok: false; error: string };

export async function consumeTeamsLinkToken(
  token: string,
): Promise<ConsumeTeamsLinkResult> {
  const trimmed = token.trim();
  if (!trimmed) return { ok: false, error: "Missing token." };

  const record = await prisma.teamsLinkToken.findUnique({
    where: { token: trimmed },
  });

  if (!record) return { ok: false, error: "Invalid or unknown token." };
  if (record.used) return { ok: false, error: "This link has already been used." };
  if (record.expiresAt.getTime() < Date.now()) {
    return { ok: false, error: "This link has expired. Generate a new one." };
  }

  await prisma.teamsLinkToken.update({
    where: { id: record.id },
    data: { used: true },
  });

  return { ok: true, userId: record.userId };
}
