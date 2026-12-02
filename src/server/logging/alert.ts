// src/server/logging/alert.ts
//
// Security alert dispatcher (Phase 9). Sends a SHORT, secret-free alert to
// administrators via Telegram (reusing the configured bot token + chat id).
// Best-effort: failures are logged and never thrown to the caller.
import "server-only";
import { logger } from "./logger";

export type AlertPriority = "low" | "medium" | "high" | "critical";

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

  const actor = typeof record.actorId === "string" ? record.actorId : "unknown";
  const ip = typeof record.ipAddress === "string" ? record.ipAddress : "unknown";
  const text =
    `🔐 <b>Security Alert</b>\n` +
    `<b>Priority:</b> ${escapeHtml(priority.toUpperCase())}\n` +
    `<b>Event:</b> ${escapeHtml(event)}\n` +
    `<b>Actor:</b> ${escapeHtml(actor)}\n` +
    `<b>Source IP:</b> ${escapeHtml(ip)}\n` +
    `<b>Time:</b> ${escapeHtml(new Date().toISOString())}`;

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