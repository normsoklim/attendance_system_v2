export {
  sendAttendanceTeamsAlert,
  sendCorrectionTeamsAlert,
  sendCorrectionReviewTeamsAlert,
  sendPermissionTeamsAlert,
  sendPermissionReviewTeamsAlert,
  sendAttendanceReminderTeams,
} from "./teams.service";
export {
  getTeamsChannelConfig,
  getTeamsBotToken,
  isTeamsEnabled,
  normalizeTeamsServiceUrl,
  resolveTeamsChannel,
  sendTeamsActivity,
  sendTeamsDirectMessage,
  updateTeamsActivity,
  type TeamsFileAttachment,
} from "./teams.client";
export {
  buildAttendanceCard,
  buildAttendanceReminderCard,
  buildAttendanceResultCard,
  buildCorrectionCard,
  buildPermissionCard,
  buildTeamsNoticeCard,
  buildTeamsSetupCard,
} from "./teams.card";
export type { TeamsAdaptiveCard } from "./teams.card";
export type {
  AttendanceSource,
  AttendanceTeamsMessage,
  CorrectionTeamsMessage,
  PermissionTeamsMessage,
} from "./teams.types";
