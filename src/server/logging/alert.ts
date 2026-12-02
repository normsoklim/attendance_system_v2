// src/server/logging/alert.ts
//
// Security alert dispatcher (Phase 9). Sends a SHORT, secret-free alert to
// administrators via Telegram (reusing the configured bot token + chat id).
// Best-effort: failures are logged and never thrown to the caller.
import "server-only";
import { logger } from "./logger";
import { parseDeviceInfo } from "@/server/security/device-info";
import { formatDateTimeDisplay } from "@/lib/format/dates";
import { prisma } from "@/server/database/prisma";

export type AlertPriority = "low" | "medium" | "high" | "critical";

/**
 * Resolve a human-readable actor name from a user id. Prefers the profile
 * name, then the account name, then the email. Best-effort: returns `null`
 * when the id is missing/unknown or the lookup fails (never throws).
 */
async function resolveActorName(actorId: string): Promise<string | null> {
  if (!actorId || actorId === "unknown") return null;
  try {
    const user = await prisma.user.findUnique({
      where: { id: actorId },
      select: { name: true, email: true, profile: { select: { name: true } } },
    });
    if (!user) return null;
    return user.profile?.name || user.name || user.email || null;
  } catch (err) {
    logger.warn({ event: "SECURITY_ALERT_ACTOR_LOOKUP_FAILED", err });
    return null;
  }
}

function escapeHtml(value: string): string {
  const amp = String.fromCharCode(38);
  return value
    .replace(/&/g, amp + "amp;")
    .replace(/</g, amp + "lt;")
    .replace(/>/g, amp + "gt;");
}

/**
 * Dispatch a security alert. Only non-sensitive fields are included; the
 * caller-supplied `record` is expected to be already redacted.
 */
export async function sendSecurityAlert(
  event: string,
  priority: AlertPriority,
  record: Record<string, unknown>
): Promise<void> {
  const token =
    process.env.TELEGRAM_SECURITY_ALERT_TOKEN ||
    process.env.TELEGRAM_BOT_TOKEN ||
    process.env.TELEGRAM_LOGIN_BOT_TOKEN;
  const chatId =
    process.env.TELEGRAM_SECURITY_ALERT_CHAT_ID ||
    process.env.SECURITY_ALERT_CHAT_ID ||
    process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    // Not configured — skip silently (the event is still in the logs).
    return;
  }

  const actorId = typeof record.actorId === "string" ? record.actorId : "unknown";
  // Prefer a human-readable name; fall back to the raw id when unresolved.
  const actorName = await resolveActorName(actorId);
  const actor = actorName
    ? `${actorName} (${actorId})`
    : actorId;
  const ip = typeof record.ipAddress === "string" ? record.ipAddress : "unknown";
  const userAgent = typeof record.userAgent === "string" ? record.userAgent : "";
  const device = parseDeviceInfo(userAgent);
  const deviceLine =
    `<b>Device:</b> ${escapeHtml(device.deviceType)} · ` +
    `${escapeHtml(device.os)} · ${escapeHtml(device.browser)}`;
  const now = new Date();
  // Human-readable local time (DD-MM-YYYY HH:mm, UTC+7) with the exact ISO
  // timestamp in parentheses for unambiguous correlation with the logs.
  const timeLine =
    `${formatDateTimeDisplay(now)} (${escapeHtml(now.toISOString())})`;
  const text =
    `🔐 <b>Security Alert</b>\n` +
    `<b>Priority:</b> ${escapeHtml(priority.toUpperCase())}\n` +
    `<b>Event:</b> ${escapeHtml(event)}\n` +
    `<b>Actor:</b> ${escapeHtml(actor)}\n` +
    `<b>Source IP:</b> ${escapeHtml(ip)}\n` +
    `${deviceLine}\n` +
    `<b>Time:</b> ${timeLine}`;

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_notification: priority === "low",
      }),
    });
    if (!res.ok) {
      logger.warn({ event: "SECURITY_ALERT_SEND_FAILED", status: res.status });
    }
  } catch (err) {
    logger.warn({ event: "SECURITY_ALERT_SEND_ERROR", err });
  }
}