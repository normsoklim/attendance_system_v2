// src/server/integrations/telegram/telegram.service.ts
import {
  sendTelegramMessage,
  sendTelegramDirectMessage,
  sendTelegramDirectPhoto,
  sendTelegramPhoto,
  type TelegramInlineKeyboard,
} from "./telegram.client";
import {
  buildAttendanceMessage,
  buildCorrectionMessage,
  buildPermissionMessage,
} from "./telegram.message";
import {
  ACTION_ICON,
  CATEGORY_ICON,
  escapeHtml,
  iconUrl,
} from "@/lib/branding";
import type {
  AttendanceTelegramMessage,
  CorrectionTelegramMessage,
  PermissionTelegramMessage,
} from "./telegram.types";

// Each alert type is delivered by its own dedicated bot + chat:
//   attendance -> attendance bot
//   correction -> correction bot
//   permission -> permission bot
// This replaces the old single-bot + topic-routing + leave-bot delegation model.

export async function sendAttendanceTelegramAlert(message: AttendanceTelegramMessage) {
  // Telegram's HTML parse_mode does not support  tags, so we send the icon
  // as a photo with the message text as caption instead.
  const iconUrlValue = iconUrl(ACTION_ICON[message.action] ?? "checkin.png");
  const caption = buildAttendanceMessage(message);

  await sendTelegramPhoto("attendance", iconUrlValue, caption);
}

export async function sendCorrectionTelegramAlert(message: CorrectionTelegramMessage) {
  // Send as photo with caption for consistent visual identity across all alerts.
  const iconUrlValue = iconUrl(CATEGORY_ICON.correction);
  const caption = buildCorrectionMessage(message);

  // Attach Approve / Reject buttons only for a pending request (no decision yet).
  const inlineKeyboard: TelegramInlineKeyboard | undefined =
    message.id && !message.status
      ? [
          [
            { text: "Approve", callback_data: `corr:approve:${message.id}` },
            { text: "Reject", callback_data: `corr:reject:${message.id}` },
          ],
        ]
      : undefined;

  await sendTelegramPhoto("correction", iconUrlValue, caption, {
    inlineKeyboard,
  });
}

export async function sendCorrectionReviewTelegramAlert(message: CorrectionTelegramMessage) {
  const iconUrlValue = iconUrl(CATEGORY_ICON.correction);
  const caption = buildCorrectionMessage(message);

  await sendTelegramPhoto("correction", iconUrlValue, caption);
}

/**
 * New leave request. When the request id is known, Approve / Reject inline
 * buttons are attached so the boss / HR can act straight from the chat.
 */
export async function sendPermissionTelegramAlert(message: PermissionTelegramMessage) {
  const iconUrlValue = iconUrl(CATEGORY_ICON.permission);
  const caption = buildPermissionMessage(message);

  const inlineKeyboard: TelegramInlineKeyboard | undefined = message.id
    ? [
        [
          { text: "Approve", callback_data: `perm:approve:${message.id}` },
          { text: "Reject", callback_data: `perm:reject:${message.id}` },
        ],
      ]
    : undefined;

  await sendTelegramPhoto("permission", iconUrlValue, caption, {
    inlineKeyboard,
  });
}

/** Review outcome (approved / rejected) — no buttons, just the decision card. */
export async function sendPermissionReviewTelegramAlert(message: PermissionTelegramMessage) {
  const iconUrlValue = iconUrl(CATEGORY_ICON.permission);
  const caption = buildPermissionMessage(message);

  await sendTelegramPhoto("permission", iconUrlValue, caption);
}

/**
 * Send a personal "you forgot to check in / check out" reminder straight to a
 * staff member's own Telegram chat.
 *
 * Unlike the office-wide alerts above, this is a 1:1 direct message sent with
 * the attendance bot. It returns `true` when Telegram delivered it and `false`
 * otherwise (e.g. the staff member has never opened a conversation with the
 * attendance bot, so Telegram refuses the message). It never throws.
 */
export async function sendAttendanceReminderTelegram(params: {
  chatId: string;
  staffName: string;
  eventTypeLabel: string;
  date: string;
  appUrl?: string;
  /**
   * The linked FaceAttend user id. When present (together with `intent`), inline
   * "Check in" / "Check out" buttons are attached so the employee can record
   * attendance with one tap straight from the reminder.
   */
  userId?: string;
  /** Which half of the day this reminder is about (drives the button label). */
  intent?: "check-in" | "check-out";
}): Promise<boolean> {
  const appUrl = params.appUrl || process.env.NEXT_PUBLIC_APP_URL || "";
  const lines = [
    `<b>Attendance Reminder</b>`,
    ``,
    `Hi ${escapeHtml(params.staffName)},`,
    `You have not recorded your <b>${escapeHtml(params.eventTypeLabel)}</b> for ${escapeHtml(params.date)}.`,
    ``,
    `Tap below to record it now, or open the app to check in / out.`,
  ];
  if (appUrl) {
    lines.push(``, ` <a href="${escapeHtml(appUrl)}">Open Attendance App</a>`);
  }

  // Attach a single inline button that records the matching attendance event
  // without leaving Telegram. The callback (att:<intent>:<userId>) is handled by
  // the webhook, which verifies the tap came from this employee's own chat.
  const inlineKeyboard: TelegramInlineKeyboard | undefined =
    params.userId && params.intent
      ? [
          [
            {
              text: params.intent === "check-in" ? "Check in" : "Check out",
              callback_data: `att:${params.intent}:${params.userId}`,
            },
          ],
        ]
      : undefined;

  // Sent with the dedicated reminder bot (TELEGRAM_REMINDER_TOKEN), so the
  // employee must have started a conversation with THAT bot.
  return sendTelegramDirectMessage("reminder", params.chatId, lines.join("\n"), {
    inlineKeyboard,
  });
}

/**
 * Send an attendance QR code (as a PNG image) straight to a staff member's own
 * Telegram chat. Triggered manually by an admin / HR / boss / super admin from
 * the staff directory so an employee who forgot to check in / out can scan the
 * code from their phone.
 *
 * Returns `true` when Telegram delivered the photo and `false` otherwise (e.g.
 * the employee has never opened a conversation with the attendance bot). Never
 * throws.
 */
export async function sendAttendanceQrTelegram(params: {
  chatId: string;
  staffName: string;
  eventTypeLabel: string;
  qrPng: Buffer;
  appUrl?: string;
  /** Linked user id — enables the one-tap Check in / Check out button. */
  userId?: string;
  /** Which half of the day this reminder is about (drives the button label). */
  intent?: "check-in" | "check-out";
}): Promise<boolean> {
  const appUrl = params.appUrl || process.env.NEXT_PUBLIC_APP_URL || "";
  const caption = [
    `<b>Attendance Reminder</b>`,
    ``,
    `Hi ${escapeHtml(params.staffName)},`,
    `You have not recorded your <b>${escapeHtml(params.eventTypeLabel)}</b>.`,
    ``,
    `Scan the QR below, or tap the button to record it instantly.`,
    ...(appUrl ? [``, ` <a href="${escapeHtml(appUrl)}">Open Attendance App</a>`] : []),
  ].join("\n");

  // Attach the one-tap Check in / Check out button to the QR photo so the
  // employee can either scan the code OR tap the button in the same message.
  const inlineKeyboard: TelegramInlineKeyboard | undefined =
    params.userId && params.intent
      ? [
          [
            {
              text: params.intent === "check-in" ? "Check in" : "Check out",
              callback_data: `att:${params.intent}:${params.userId}`,
            },
          ],
        ]
      : undefined;

  // Sent with the dedicated reminder bot (TELEGRAM_REMINDER_TOKEN), matching the
  // text reminder above so both arrive from the same bot the employee connected.
  return sendTelegramDirectPhoto("reminder", params.chatId, params.qrPng, caption, {
    inlineKeyboard,
  });
}
