// src/server/integrations/telegram/telegram.client.ts
import "server-only";

const TELEGRAM_API = "https://api.telegram.org";

export type TelegramInlineButton = {
  text: string;
  callback_data: string;
};

export type TelegramInlineKeyboard = TelegramInlineButton[][];

/**
 * The notification bots. Each alert type is delivered by its own bot so
 * attendance / correction / permission / reminder traffic lands in a separate
 * chat with a separate token (no shared topic routing, no single point of
 * failure).
 *
 *   attendance -> TELEGRAM_ATTENDANCE_BOT_TOKEN / TELEGRAM_ATTENDANCE_CHAT_ID
 *   correction -> TELEGRAM_CORRECTION_BOT_TOKEN / TELEGRAM_CORRECTION_CHAT_ID
 *   permission -> TELEGRAM_PERMISSION_BOT_TOKEN / TELEGRAM_PERMISSION_CHAT_ID
 *   reminder   -> TELEGRAM_REMINDER_TOKEN   / TELEGRAM_REMINDER_CHAT_ID
 *
 * The `reminder` bot is the dedicated check-in / check-out reminder bot: the
 * 1:1 "you forgot to check in / out" direct messages (text + QR) are sent with
 * its token, and the account-connection deep link points at its username.
 */
export type TelegramBot = "attendance" | "correction" | "permission" | "reminder" | "security";

const BOT_ENV: Record<TelegramBot, { token: string; chatId: string }> = {
  attendance: {
    token: "TELEGRAM_ATTENDANCE_BOT_TOKEN",
    chatId: "TELEGRAM_ATTENDANCE_CHAT_ID",
  },
  correction: {
    token: "TELEGRAM_CORRECTION_BOT_TOKEN",
    chatId: "TELEGRAM_CORRECTION_CHAT_ID",
  },
  permission: {
    token: "TELEGRAM_PERMISSION_BOT_TOKEN",
    chatId: "TELEGRAM_PERMISSION_CHAT_ID",
  },
  reminder: {
    token: "TELEGRAM_REMINDER_TOKEN",
    chatId: "TELEGRAM_REMINDER_CHAT_ID",
  },
  // Dedicated security alert bot. Used for security events such as new user
  // registration pending admin approval. Configured via
  // TELEGRAM_SECURITY_ALERT_TOKEN / TELEGRAM_SECURITY_ALERT_CHAT_ID.
  security: {
    token: "TELEGRAM_SECURITY_ALERT_TOKEN",
    chatId: "TELEGRAM_SECURITY_ALERT_CHAT_ID",
  },
};

/**
 * Resolve the token + chat id for a bot from the environment. Returns `null`
 * when either value is missing so callers can decide whether to throw (outbound
 * alerts) or skip (best-effort direct messages).
 */
export function resolveTelegramBot(
  bot: TelegramBot,
): { token: string; chatId: string } | null {
  const env = BOT_ENV[bot];
  const token = process.env[env.token];
  const chatId = process.env[env.chatId];
  if (!token || !chatId) return null;
  return { token, chatId };
}

/** True when the given bot has both a token and a chat id configured. */
export function isTelegramBotConfigured(bot: TelegramBot): boolean {
  return resolveTelegramBot(bot) !== null;
}

/**
 * Send an HTML message to a bot's configured chat.
 *
 * Link previews are disabled so location links never add a big map card under
 * the notification, and the message is sent silently (no notification sound
 * spam for high-volume attendance traffic) unless `silent` is set to false.
 *
 * Pass `inlineKeyboard` to attach Approve / Reject style buttons whose taps are
 * delivered to the webhook as callback queries.
 */
export async function sendTelegramMessage(
  bot: TelegramBot,
  message: string,
  options?: {
    silent?: boolean;
    inlineKeyboard?: TelegramInlineKeyboard;
    /**
     * Topic (forum) id inside the chat. When set, Telegram delivers the message
     * to that topic's thread instead of the chat's main thread.
     */
    messageThreadId?: number;
  },
) {
  const resolved = resolveTelegramBot(bot);
  if (!resolved) {
    throw new Error(`Telegram configuration missing for ${bot} bot`);
  }
  const { token, chatId } = resolved;

  const response = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      chat_id: chatId,
      text: message,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      disable_notification: options?.silent ?? false,
      ...(options?.messageThreadId !== undefined
        ? { message_thread_id: options.messageThreadId }
        : {}),
      ...(options?.inlineKeyboard
        ? { reply_markup: { inline_keyboard: options.inlineKeyboard } }
        : {}),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    let detail = "";
    try {
      const body = (await response.json()) as { description?: string; error_code?: number };
      detail = body.description ? ` (${body.error_code ?? response.status}: ${body.description})` : "";
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(`Telegram notification failed: ${response.status}${detail}`);
  }

  return response.json();
}

/**
 * Send an HTML message directly to a specific Telegram chat (a staff member's
 * own chat id, i.e. their numeric Telegram user id). Unlike
 * `sendTelegramMessage`, which always posts to the bot's shared office chat,
 * this targets one recipient and is used for personal "you forgot to check in /
 * check out" reminders.
 *
 * The message is sent with the given bot's token (attendance reminders use the
 * attendance bot), so the recipient must have started a conversation with THAT
 * bot for Telegram to deliver it.
 *
 * Returns `true` when Telegram accepted the message, `false` when it failed
 * (e.g. the user never started a conversation with the bot). Never throws, so a
 * single bad recipient cannot abort a whole reminder run.
 */
export async function sendTelegramDirectMessage(
  bot: TelegramBot,
  chatId: string,
  message: string,
  options?: {
    inlineKeyboard?: TelegramInlineKeyboard;
    silent?: boolean;
  },
): Promise<boolean> {
  const resolved = resolveTelegramBot(bot);
  if (!resolved || !chatId) return false;
  const { token } = resolved;

  try {
    const response = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        disable_notification: options?.silent ?? false,
        ...(options?.inlineKeyboard
          ? { reply_markup: { inline_keyboard: options.inlineKeyboard } }
          : {}),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      let detail = "";
      try {
        const body = (await response.json()) as { description?: string };
        detail = body.description ? ` (${body.description})` : "";
      } catch {
        // ignore non-JSON error body
      }
      console.warn(
        `[telegram.client] Direct message to ${chatId} via ${bot} bot failed: ${response.status}${detail}`,
      );
      return false;
    }

    return true;
  } catch (error) {
    console.warn(`[telegram.client] Direct message to ${chatId} via ${bot} bot threw:`, error);
    return false;
  }
}

/**
 * Send a PNG image (e.g. an attendance QR code) directly to a specific Telegram
 * chat (a staff member's own chat id). Used by the "send QR to Telegram" action
 * so an employee who forgot to check in / out can scan the code from their phone.
 *
 * Uses the given bot's token (attendance QR codes use the attendance bot), so
 * the recipient must have started a conversation with THAT bot for Telegram to
 * deliver it.
 *
 * Returns `true` when Telegram accepted the photo, `false` otherwise. Never
 * throws, so a single bad recipient cannot abort a whole run.
 */
export async function sendTelegramDirectPhoto(
  bot: TelegramBot,
  chatId: string,
  photo: Buffer,
  caption?: string,
  options?: { inlineKeyboard?: TelegramInlineKeyboard },
): Promise<boolean> {
  const resolved = resolveTelegramBot(bot);
  if (!resolved || !chatId || !photo?.length) return false;
  const { token } = resolved;

  try {
    const form = new FormData();
    form.append("chat_id", chatId);
    if (caption) {
      form.append("caption", caption);
      form.append("parse_mode", "HTML");
    }
    if (options?.inlineKeyboard) {
      form.append(
        "reply_markup",
        JSON.stringify({ inline_keyboard: options.inlineKeyboard }),
      );
    }
    form.append(
      "photo",
      new Blob([new Uint8Array(photo)], { type: "image/png" }),
      "attendance-qr.png",
    );

    const response = await fetch(`${TELEGRAM_API}/bot${token}/sendPhoto`, {
      method: "POST",
      body: form,
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      let detail = "";
      try {
        const body = (await response.json()) as { description?: string };
        detail = body.description ? ` (${body.description})` : "";
      } catch {
        // ignore non-JSON error body
      }
      console.warn(
        `[telegram.client] Direct photo to ${chatId} via ${bot} bot failed: ${response.status}${detail}`,
      );
      return false;
    }

    return true;
  } catch (error) {
    console.warn(`[telegram.client] Direct photo to ${chatId} via ${bot} bot threw:`, error);
    return false;
  }
}

export async function sendTelegramPhoto(
  bot: TelegramBot,
  photoUrl: string,
  caption?: string,
  options?: {
    inlineKeyboard?: TelegramInlineKeyboard;
    silent?: boolean;
  },
): Promise<boolean> {
  const resolved = resolveTelegramBot(bot);
  if (!resolved) return false;
  const { token, chatId } = resolved;

  try {
    const form = new FormData();
    form.append("chat_id", chatId);
    form.append("photo", photoUrl);
    if (caption) {
      form.append("caption", caption);
      form.append("parse_mode", "HTML");
    }
    if (options?.inlineKeyboard) {
      form.append(
        "reply_markup",
        JSON.stringify({ inline_keyboard: options.inlineKeyboard }),
      );
    }
    if (options?.silent) {
      form.append("disable_notification", "true");
    }

    const response = await fetch(`${TELEGRAM_API}/bot${token}/sendPhoto`, {
      method: "POST",
      body: form,
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });

    return response.ok;
  } catch (error) {
    console.warn(
      `[telegram.client] Photo to ${chatId} via ${bot} bot threw:`,
      error,
    );
    return false;
  }
}

/**
 * Answer a callback query (button tap) so the client stops showing a spinner.
 * Must use the same bot that received the tap.
 */
export async function answerTelegramCallback(
  bot: TelegramBot,
  callbackQueryId: string,
  text?: string,
) {
  const resolved = resolveTelegramBot(bot);
  if (!resolved) throw new Error(`Telegram configuration missing for ${bot} bot`);
  const { token } = resolved;

  await fetch(`${TELEGRAM_API}/bot${token}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackQueryId, text }),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
}

/**
 * Edit a previously sent message (used to swap the buttons for a decision line).
 * Must use the same bot that originally sent the message.
 */
export async function editTelegramMessage(
  bot: TelegramBot,
  chatId: string,
  messageId: number,
  text: string,
  options?: { inlineKeyboard?: TelegramInlineKeyboard },
) {
  const resolved = resolveTelegramBot(bot);
  if (!resolved) throw new Error(`Telegram configuration missing for ${bot} bot`);
  const { token } = resolved;

  await fetch(`${TELEGRAM_API}/bot${token}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(options?.inlineKeyboard
        ? { reply_markup: { inline_keyboard: options.inlineKeyboard } }
        : { reply_markup: { inline_keyboard: [] } }),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
}
