// src/server/integrations/teams/teams.types.ts
//
// The Teams message payloads are structurally identical to the Telegram ones:
// both channels render the same attendance / correction / permission data, just
// with different presentation (Adaptive Cards instead of HTML messages).
// Re-exporting the Telegram shapes keeps the two integrations in sync and means
// call sites can feed the same object to either channel.

export type {
  AttendanceSource,
  AttendanceTelegramMessage as AttendanceTeamsMessage,
  CorrectionTelegramMessage as CorrectionTeamsMessage,
  PermissionTelegramMessage as PermissionTeamsMessage,
} from "../telegram/telegram.types";
