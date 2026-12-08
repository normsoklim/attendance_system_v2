// src/server/integrations/teams/teams.service.ts
//
// High-level Teams notifications. Every function is a no-op when TEAMS_ENABLED
// is off or the matching TEAMS_*_CONVERSATION_ID is unset, so Telegram remains
// the only active channel until Teams is explicitly configured.

import "server-only";
import {
  isTeamsEnabled,
  resolveTeamsChannel,
  sendTeamsActivity,
  sendTeamsDirectMessage,
} from "./teams.client";
import {
  buildAttendanceCard,
  buildAttendanceReminderCard,
  buildCorrectionCard,
  buildPermissionCard,
} from "./teams.card";
import type {
  AttendanceTeamsMessage,
  CorrectionTeamsMessage,
  PermissionTeamsMessage,
} from "./teams.types";

export async function sendAttendanceTeamsAlert(message: AttendanceTeamsMessage) {
  const channel = resolveTeamsChannel("attendance");
  if (!channel) return;

  await sendTeamsActivity({
    ...channel,
    card: buildAttendanceCard(message),
    summary: `Attendance — ${message.staffName}`,
  });
}

export async function sendCorrectionTeamsAlert(message: CorrectionTeamsMessage) {
  const channel = resolveTeamsChannel("correction");
  if (!channel) return;

  await sendTeamsActivity({
    ...channel,
    card: buildCorrectionCard(message),
    summary: `Attendance correction — ${message.staffName}`,
  });
}

/** Review outcome card (no buttons). */
export async function sendCorrectionReviewTeamsAlert(message: CorrectionTeamsMessage) {
  const channel = resolveTeamsChannel("correction");
  if (!channel) return;

  await sendTeamsActivity({
    ...channel,
    card: buildCorrectionCard(message),
    summary: `Attendance correction ${message.status || "update"} — ${message.staffName}`,
  });
}

export async function sendPermissionTeamsAlert(message: PermissionTeamsMessage) {
  // All leave types (including sick leave) are pushed to Microsoft Teams. The
  // permission card renders the sick-leave certificate inline when it is an
  // image, or exposes an "Open document" action for PDFs/other files.
  const channel = resolveTeamsChannel("permission");
  if (!channel) return;

  await sendTeamsActivity({
    ...channel,
    card: buildPermissionCard(message),
    summary: `Leave request — ${message.staffName}`,
  });
}

/** Review outcome card (no buttons). */
export async function sendPermissionReviewTeamsAlert(message: PermissionTeamsMessage) {
  const channel = resolveTeamsChannel("permission");
  if (!channel) return;

  await sendTeamsActivity({
    ...channel,
    card: buildPermissionCard(message),
    summary: `Leave request ${message.status || "update"} — ${message.staffName}`,
  });
}

/**
 * Proactive 1:1 attendance reminder. The employee must have connected Teams via
 * the profile card first, which stores the conversation id + service URL.
 * Returns true when Teams accepted the card, false otherwise. Never throws.
 */
export async function sendAttendanceReminderTeams(params: {
  conversationId: string;
  serviceUrl: string;
  staffName: string;
  eventTypeLabel: string;
  date: string;
  appUrl?: string;
  userId?: string;
  intent?: "check-in" | "check-out";
}): Promise<boolean> {
  if (!isTeamsEnabled()) return false;
  if (!params.conversationId || !params.serviceUrl) return false;

  return sendTeamsDirectMessage({
    conversationId: params.conversationId,
    serviceUrl: params.serviceUrl,
    card: buildAttendanceReminderCard(params),
    summary: `Attendance reminder — ${params.eventTypeLabel}`,
  });
}
