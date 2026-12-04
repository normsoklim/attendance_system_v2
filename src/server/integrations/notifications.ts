// src/server/integrations/notifications.ts
//
// Channel fan-out for the office notifications. Telegram is the existing
// channel; Microsoft Teams is added in parallel behind TEAMS_ENABLED. Keeping
// the fan-out here means attendance / correction / permission code does not
// have to know which channels are active, and a failure in one channel never
// blocks the other.

import "server-only";
import {
  sendAttendanceTelegramAlert,
  sendCorrectionReviewTelegramAlert,
  sendCorrectionTelegramAlert,
  sendPermissionReviewTelegramAlert,
  sendPermissionTelegramAlert,
} from "./telegram";
import {
  sendAttendanceTeamsAlert,
  sendCorrectionReviewTeamsAlert,
  sendCorrectionTeamsAlert,
  sendPermissionReviewTeamsAlert,
  sendPermissionTeamsAlert,
} from "./teams";
import type {
  AttendanceTeamsMessage,
  CorrectionTeamsMessage,
  PermissionTeamsMessage,
} from "./teams";

type Delivery = { channel: string; run: () => Promise<unknown> };

async function deliver(kind: string, deliveries: Delivery[]) {
  const results = await Promise.allSettled(
    deliveries.map((delivery) => delivery.run()),
  );

  results.forEach((result, index) => {
    if (result.status === "rejected") {
      console.error(
        `[notifications] ${kind} via ${deliveries[index].channel} failed:`,
        result.reason,
      );
    }
  });
}

export async function sendAttendanceAlert(message: AttendanceTeamsMessage) {
  await deliver("attendance", [
    { channel: "telegram", run: () => sendAttendanceTelegramAlert(message) },
    { channel: "teams", run: () => sendAttendanceTeamsAlert(message) },
  ]);
}

export async function sendCorrectionAlert(message: CorrectionTeamsMessage) {
  await deliver("correction", [
    { channel: "telegram", run: () => sendCorrectionTelegramAlert(message) },
    { channel: "teams", run: () => sendCorrectionTeamsAlert(message) },
  ]);
}

export async function sendCorrectionReviewAlert(message: CorrectionTeamsMessage) {
  await deliver("correction-review", [
    {
      channel: "telegram",
      run: () => sendCorrectionReviewTelegramAlert(message),
    },
    {
      channel: "teams",
      run: () => sendCorrectionReviewTeamsAlert(message),
    },
  ]);
}

export async function sendPermissionAlert(message: PermissionTeamsMessage) {
  await deliver("permission", [
    { channel: "telegram", run: () => sendPermissionTelegramAlert(message) },
    { channel: "teams", run: () => sendPermissionTeamsAlert(message) },
  ]);
}

export async function sendPermissionReviewAlert(message: PermissionTeamsMessage) {
  await deliver("permission-review", [
    {
      channel: "telegram",
      run: () => sendPermissionReviewTelegramAlert(message),
    },
    {
      channel: "teams",
      run: () => sendPermissionReviewTeamsAlert(message),
    },
  ]);
}
