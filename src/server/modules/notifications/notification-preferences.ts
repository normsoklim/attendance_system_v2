// src/server/modules/notifications/notification-preferences.ts
//
// Per-employee reminder channel resolution.
//
// The system can deliver an attendance reminder over three independent
// channels: Email, Telegram and Microsoft Teams. Whether a channel is used for
// a given employee is decided by TWO separate conditions:
//
//   1. enabled   – the employee (or an admin) turned the channel on.
//                  Stored as `emailRemindersEnabled`, `telegramRemindersEnabled`
//                  and `teamsRemindersEnabled` on the User row. All three
//                  default to `true`.
//
//   2. available – the channel can actually reach this employee right now:
//                  an email address exists, a Telegram chat is linked, a Teams
//                  conversation reference is stored, and the Teams integration
//                  is configured on the server.
//
// A channel is only used when it is BOTH enabled AND available. Keeping the two
// concepts separate is what lets the admin UI say "Telegram is on, but this
// employee has not connected the bot yet" instead of silently dropping the
// reminder.
//
// This module is deliberately free of side effects: it only reads the user row
// and the Teams feature flag, so it can be unit-tested and reused by the cron
// job, the admin API and the profile page.

import { ReminderChannel } from "@prisma/client";
import { isTeamsEnabled } from "@/server/integrations/teams";

/**
 * The subset of the User row this module needs. Declared structurally so the
 * resolver can be called with a full Prisma `User`, a `select`ed partial, or a
 * plain object in tests.
 */
export interface ReminderPreferenceUser {
  email?: string | null;
  emailRemindersEnabled?: boolean | null;
  telegramChatId?: string | null;
  telegramId?: string | null;
  telegramRemindersEnabled?: boolean | null;
  teamsConversationId?: string | null;
  teamsServiceUrl?: string | null;
  teamsRemindersEnabled?: boolean | null;
}

/** Why a channel is not being used. `null` means the channel is active. */
export type ReminderChannelBlockReason =
  | "DISABLED_BY_PREFERENCE"
  | "NO_EMAIL_ADDRESS"
  | "TELEGRAM_NOT_CONNECTED"
  | "TEAMS_NOT_CONNECTED"
  | "TEAMS_INTEGRATION_DISABLED";

/** Resolution result for a single channel. */
export interface ReminderChannelState {
  channel: ReminderChannel;
  /** The employee/admin preference flag. */
  enabled: boolean;
  /** The channel can physically reach the employee right now. */
  available: boolean;
  /** `enabled && available` — the only condition under which we send. */
  active: boolean;
  /** Populated when `active` is false, for admin diagnostics. */
  reason: ReminderChannelBlockReason | null;
}

/** All three channels, resolved for one employee. */
export type ReminderChannelStates = Record<ReminderChannel, ReminderChannelState>;

/**
 * Resolve every reminder channel for one employee.
 *
 * Order of checks per channel: preference first, then reachability. That order
 * matters for the admin UI — "disabled" is a deliberate choice and should be
 * reported as such, not as a connection problem.
 */
export function resolveReminderChannels(
  user: ReminderPreferenceUser,
): ReminderChannelStates {
  // --- Email -------------------------------------------------------------
  const emailEnabled = user.emailRemindersEnabled !== false; // default ON
  const hasEmail = Boolean(user.email && user.email.trim().length > 0);
  const email: ReminderChannelState = {
    channel: ReminderChannel.EMAIL,
    enabled: emailEnabled,
    available: hasEmail,
    active: emailEnabled && hasEmail,
    reason: !emailEnabled
      ? "DISABLED_BY_PREFERENCE"
      : !hasEmail
        ? "NO_EMAIL_ADDRESS"
        : null,
  };

  // --- Telegram ----------------------------------------------------------
  // The chat id is captured at link time; older accounts only have the numeric
  // Telegram id, which the bot can still address.
  const telegramEnabled = user.telegramRemindersEnabled !== false;
  const telegramChatId = user.telegramChatId || user.telegramId;
  const hasTelegram = Boolean(telegramChatId);
  const telegram: ReminderChannelState = {
    channel: ReminderChannel.TELEGRAM,
    enabled: telegramEnabled,
    available: hasTelegram,
    active: telegramEnabled && hasTelegram,
    reason: !telegramEnabled
      ? "DISABLED_BY_PREFERENCE"
      : !hasTelegram
        ? "TELEGRAM_NOT_CONNECTED"
        : null,
  };

  // --- Microsoft Teams ---------------------------------------------------
  // Teams needs BOTH the Bot Framework conversation reference (id + service
  // URL) AND the server-side integration to be configured. A missing app
  // registration is a deployment problem, not an employee problem, so it gets
  // its own reason code.
  const teamsEnabled = user.teamsRemindersEnabled !== false;
  const teamsConfigured = isTeamsEnabled();
  const hasTeamsConversation = Boolean(
    user.teamsConversationId && user.teamsServiceUrl,
  );
  const teams: ReminderChannelState = {
    channel: ReminderChannel.TEAMS,
    enabled: teamsEnabled,
    available: teamsConfigured && hasTeamsConversation,
    active: teamsEnabled && teamsConfigured && hasTeamsConversation,
    reason: !teamsEnabled
      ? "DISABLED_BY_PREFERENCE"
      : !teamsConfigured
        ? "TEAMS_INTEGRATION_DISABLED"
        : !hasTeamsConversation
          ? "TEAMS_NOT_CONNECTED"
          : null,
  };

  return {
    [ReminderChannel.EMAIL]: email,
    [ReminderChannel.TELEGRAM]: telegram,
    [ReminderChannel.TEAMS]: teams,
  };
}

/**
 * The channels a reminder should actually be sent on for this employee.
 *
 * Returns an empty array when the employee cannot be reached on any channel —
 * the caller reports that case to Admin/HR instead of silently doing nothing.
 */
export function activeReminderChannels(
  user: ReminderPreferenceUser,
): ReminderChannel[] {
  const states = resolveReminderChannels(user);
  return (Object.values(states) as ReminderChannelState[])
    .filter((state) => state.active)
    .map((state) => state.channel);
}

/** True when at least one channel can reach the employee. */
export function hasReachableChannel(user: ReminderPreferenceUser): boolean {
  return activeReminderChannels(user).length > 0;
}

/**
 * Human-readable explanation of why a channel is inactive, for the admin UI and
 * for the "reminders not delivered" report.
 */
export function describeBlockReason(
  reason: ReminderChannelBlockReason | null,
): string | null {
  switch (reason) {
    case "DISABLED_BY_PREFERENCE":
      return "Turned off in the employee's notification settings";
    case "NO_EMAIL_ADDRESS":
      return "No email address on file";
    case "TELEGRAM_NOT_CONNECTED":
      return "Telegram bot not connected";
    case "TEAMS_NOT_CONNECTED":
      return "Microsoft Teams bot not connected";
    case "TEAMS_INTEGRATION_DISABLED":
      return "Microsoft Teams integration is not configured on the server";
    default:
      return null;
  }
}
