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
  type TeamsFileAttachment,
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
  const channel = resolveTeamsChannel("permission");
  if (!channel) return;

  const fileAttachments: TeamsFileAttachment[] = [];
  // When the leave type is sick and a document URL exists, attach the file so
  // reviewers can download/view it directly in Teams instead of only seeing a link.
  if (message.leaveType === "sick" && message.documentUrl) {
    const fileName = message.documentUrl.split("/").pop() || "medical-document";
    const contentType = /\.(pdf)$/i.test(fileName)
      ? "application/pdf"
      : /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(fileName)
        ? "image/*"
        : "application/octet-stream";
    fileAttachments.push({
      contentType,
      contentUrl: message.documentUrl,
      name: fileName,
    });
  }

  await sendTeamsActivity({
    ...channel,
    card: buildPermissionCard(message),
    summary: `Leave request — ${message.staffName}`,
    fileAttachments: fileAttachments.length > 0 ? fileAttachments : undefined,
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
