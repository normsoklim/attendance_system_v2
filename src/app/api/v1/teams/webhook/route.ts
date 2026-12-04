// src/app/api/v1/teams/webhook/route.ts
//
// Microsoft Teams / Azure Bot Service messaging endpoint.
//
// Point the Azure Bot "Messaging endpoint" at:
//   https://YOUR_HOST/api/v1/teams/webhook
//
// Handles:
//   - conversationUpdate  -> log/capture the Bot Framework conversation id +
//                            service URL and post a setup card when the bot is
//                            added to a team/channel or personal chat.
//   - message /start ...   -> link a FaceAttend account to a Teams personal chat.
//   - message /stop        -> disable Teams reminders for that chat.
//   - message /status      -> report the connection state.
//   - Adaptive Card taps   -> Approve / Reject correction or leave requests, or
//                            record a one-tap attendance event.
//
// Inbound requests are verified with the Bot Framework JWT (issuer
// https://api.botframework.com, audience MICROSOFT_APP_ID, serviceurl claim).
// TEAMS_WEBHOOK_SECRET can additionally authorise a request via the
// x-teams-webhook-secret header for local/manual testing.

import crypto from "crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { prisma } from "@/server/database/prisma";
import { consumeTeamsLinkToken } from "@/server/modules/auth/teamsLink";
import { recordTelegramAttendance } from "@/server/modules/attendance/telegram-attendance.service";
import {
  reviewAttendanceCorrection,
  reviewPermissionRequest,
} from "@/server/modules/chat-actions/review.service";
import {
  buildAttendanceResultCard,
  buildCorrectionCard,
  buildPermissionCard,
  buildTeamsNoticeCard,
  buildTeamsSetupCard,
  type TeamsAdaptiveCard,
} from "@/server/integrations/teams/teams.card";
import {
  getTeamsChannelConfig,
  isTeamsEnabled,
  normalizeTeamsServiceUrl,
  sendTeamsActivity,
  updateTeamsActivity,
} from "@/server/integrations/teams/teams.client";

export const dynamic = "force-dynamic";

const BOT_FRAMEWORK_ISSUER = "https://api.botframework.com";
const BOT_FRAMEWORK_JWKS = createRemoteJWKSet(
  new URL("https://login.botframework.com/v1/.well-known/keys"),
);

type TeamsAccount = {
  id?: string;
  name?: string;
  aadObjectId?: string;
  role?: string;
};

type TeamsConversation = {
  id?: string;
  name?: string;
  conversationType?: string;
  tenantId?: string;
  isGroup?: boolean;
};

type TeamsActivity = {
  type: string;
  id?: string;
  replyToId?: string;
  serviceUrl?: string;
  channelId?: string;
  from?: TeamsAccount;
  recipient?: TeamsAccount;
  conversation?: TeamsConversation;
  channelData?: {
    tenant?: { id?: string };
    team?: { id?: string };
    channel?: { id?: string };
  };
  text?: string;
  value?: unknown;
  membersAdded?: TeamsAccount[];
  membersRemoved?: TeamsAccount[];
};

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function secretsMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function activityConversationId(activity: TeamsActivity): string {
  return activity.conversation?.id || "";
}

function activityServiceUrl(activity: TeamsActivity): string {
  return activity.serviceUrl || "";
}

function actorName(activity: TeamsActivity): string {
  return activity.from?.name?.trim() || "Teams user";
}

function readActionValue(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Verify the request came from the Bot Framework service. The shared-secret
 * header is an optional alternate path for local testing; Teams itself always
 * uses the signed JWT.
 */
async function authenticate(
  request: Request,
  activity: TeamsActivity,
): Promise<{ ok: true; via: "secret" | "jwt" } | { ok: false; error: string }> {
  const secret = process.env.TEAMS_WEBHOOK_SECRET;
  const provided = request.headers.get("x-teams-webhook-secret");
  if (secret && provided && secretsMatch(provided, secret)) {
    return { ok: true, via: "secret" };
  }

  const appId = (process.env.MICROSOFT_APP_ID || "").trim();
  if (!appId) {
    return { ok: false, error: "MICROSOFT_APP_ID is not configured." };
  }

  const authorization = request.headers.get("authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return { ok: false, error: "Missing Bot Framework bearer token." };
  }

  try {
    const { payload } = await jwtVerify(authorization.slice(7), BOT_FRAMEWORK_JWKS, {
      issuer: BOT_FRAMEWORK_ISSUER,
      audience: appId,
      clockTolerance: 300,
    });

    const serviceUrlClaim =
      typeof payload.serviceurl === "string" ? payload.serviceurl : "";
    const serviceUrl = activityServiceUrl(activity);
    if (!serviceUrlClaim) {
      return { ok: false, error: "Token is missing the serviceurl claim." };
    }
    if (!serviceUrl) {
      return { ok: false, error: "Activity is missing serviceUrl." };
    }

    if (
      normalizeTeamsServiceUrl(serviceUrlClaim) !==
      normalizeTeamsServiceUrl(serviceUrl)
    ) {
      return { ok: false, error: "Token serviceurl does not match the activity." };
    }

    return { ok: true, via: "jwt" };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Invalid Bot Framework token.",
    };
  }
}

async function reply(activity: TeamsActivity, card: TeamsAdaptiveCard) {
  const serviceUrl = activityServiceUrl(activity);
  const conversationId = activityConversationId(activity);
  if (!serviceUrl || !conversationId) return;

  await sendTeamsActivity({
    serviceUrl,
    conversationId,
    card,
    summary: card.fallbackText,
  });
}

/**
 * Replace the card that produced an Action.Submit. Teams puts the original
 * activity id on replyToId; if it is absent (or the update fails), send a new
 * card instead so the user still sees the outcome.
 */
async function updateOrReply(activity: TeamsActivity, card: TeamsAdaptiveCard) {
  const serviceUrl = activityServiceUrl(activity);
  const conversationId = activityConversationId(activity);
  const activityId = activity.replyToId || activity.id;

  if (serviceUrl && conversationId && activityId) {
    try {
      await updateTeamsActivity({
        serviceUrl,
        conversationId,
        activityId,
        card,
        summary: card.fallbackText,
      });
      return;
    } catch (error) {
      console.warn("[teams-webhook] Could not update card; sending a new one:", error);
    }
  }

  await reply(activity, card);
}

async function handleConversationUpdate(activity: TeamsActivity) {
  const conversationId = activityConversationId(activity);
  const serviceUrl = activityServiceUrl(activity);
  const conversationType = activity.conversation?.conversationType;
  const tenantId =
    activity.conversation?.tenantId || activity.channelData?.tenant?.id;

  console.info("[teams-webhook] conversationUpdate", {
    conversationId,
    serviceUrl,
    conversationType,
    tenantId,
    teamId: activity.channelData?.team?.id,
    channelId: activity.channelData?.channel?.id,
  });

  if (!conversationId || !serviceUrl) return;

  const botId = activity.recipient?.id;
  const teamsAppId = (process.env.MICROSOFT_APP_ID || "").trim();
  const added = activity.membersAdded || [];
  const botAdded = added.some(
    (member) =>
      member.id &&
      (member.id === botId || (teamsAppId && member.id === `28:${teamsAppId}`)),
  );

  if (!botAdded) return;

  try {
    await reply(
      activity,
      buildTeamsSetupCard({
        conversationId,
        serviceUrl: normalizeTeamsServiceUrl(serviceUrl),
        conversationType,
      }),
    );
  } catch (error) {
    console.warn("[teams-webhook] Could not send setup card:", error);
  }
}

async function handleStartCommand(activity: TeamsActivity, token: string) {
  const conversationId = activityConversationId(activity);
  const serviceUrl = activityServiceUrl(activity);
  const conversationType = activity.conversation?.conversationType;

  if (conversationType !== "personal") {
    await reply(
      activity,
      buildTeamsNoticeCard(
        "Connect from a personal chat",
        "For private attendance reminders, open a personal chat with the Attendance bot and send the connect command there.",
        "warning",
      ),
    );
    return;
  }

  if (!conversationId || !serviceUrl) {
    await reply(
      activity,
      buildTeamsNoticeCard(
        "Connection failed",
        "The Teams conversation reference is missing. Please try the connect link again.",
        "attention",
      ),
    );
    return;
  }

  const result = await consumeTeamsLinkToken(token);
  if (result.ok === false) {
    await reply(
      activity,
      buildTeamsNoticeCard(
        "Connection failed",
        `${result.error} Please generate a new link in FaceAttend and try again.`,
        "attention",
      ),
    );
    return;
  }

  const user = await prisma.user.update({
    where: { id: result.userId },
    data: {
      teamsConversationId: conversationId,
      teamsServiceUrl: normalizeTeamsServiceUrl(serviceUrl),
      teamsUserId: activity.from?.aadObjectId || activity.from?.id || null,
      teamsTenantId:
        activity.conversation?.tenantId ||
        activity.channelData?.tenant?.id ||
        null,
      teamsLinkedAt: new Date(),
      teamsReviewNeeded: false,
      teamsRemindersEnabled: true,
    },
    select: { name: true },
  });

  await reply(
    activity,
    buildTeamsNoticeCard(
      "✅ Microsoft Teams connected",
      `Hi ${user.name}, your Attendance account is linked. You will receive private reminders here when you miss a check-in or check-out.`,
      "good",
    ),
  );
}

async function handleStopCommand(activity: TeamsActivity) {
  const conversationId = activityConversationId(activity);
  if (!conversationId) return;

  await prisma.user.updateMany({
    where: { teamsConversationId: conversationId },
    data: { teamsRemindersEnabled: false },
  });

  await reply(
    activity,
    buildTeamsNoticeCard(
      "Reminders paused",
      "You will no longer receive private attendance reminders in Teams. Send /start with a new connect command to enable them again.",
      "warning",
    ),
  );
}

async function handleStatusCommand(activity: TeamsActivity) {
  const conversationId = activityConversationId(activity);
  if (!conversationId) return;

  const user = await prisma.user.findFirst({
    where: { teamsConversationId: conversationId },
    select: { name: true, teamsRemindersEnabled: true, teamsLinkedAt: true },
  });

  if (!user) {
    await reply(
      activity,
      buildTeamsNoticeCard(
        "Not connected",
        "This Teams chat is not linked to an Attendance account yet. Open Profile → Microsoft Teams Notifications in the Attendance app to connect.",
        "warning",
      ),
    );
    return;
  }

  await reply(
    activity,
    buildTeamsNoticeCard(
      "Teams connection",
      `${user.name} is linked${user.teamsLinkedAt ? ` since ${user.teamsLinkedAt.toISOString().slice(0, 10)}` : ""}. Reminders are ${user.teamsRemindersEnabled ? "enabled" : "paused"}.`,
      user.teamsRemindersEnabled ? "good" : "warning",
    ),
  );
}

async function handleHelp(activity: TeamsActivity) {
  const conversationType = activity.conversation?.conversationType;
  if (conversationType !== "personal") {
    // Log channel/group activity so an administrator can capture the Bot
    // Framework conversation id even when the bot was installed before the
    // messaging endpoint existed (no conversationUpdate delivery in that case).
    console.info("[teams-webhook] channel activity", {
      conversationId: activityConversationId(activity),
      serviceUrl: activityServiceUrl(activity),
      conversationType,
      channelId: activity.channelData?.channel?.id,
      teamId: activity.channelData?.team?.id,
    });
    return;
  }

  const hasAccount = activityConversationId(activity)
    ? await prisma.user.findFirst({
        where: { teamsConversationId: activityConversationId(activity) },
        select: { id: true },
      })
    : null;

  await reply(
    activity,
    buildTeamsNoticeCard(
      hasAccount ? "Attendance bot" : "Welcome to the Attendance bot",
      hasAccount
        ? "Commands: /status — check the connection; /stop — pause reminders; /start <code> — reconnect from the Attendance app."
        : "To connect your account, open Profile → Microsoft Teams Notifications in the Attendance app and send the connect command shown there.",
      "default",
    ),
  );
}

async function handleAttendanceAction(
  activity: TeamsActivity,
  value: Record<string, unknown>,
) {
  const userId = typeof value.userId === "string" ? value.userId : "";
  const intent =
    value.intent === "check-in" || value.intent === "check-out"
      ? value.intent
      : null;

  if (!userId || !intent) {
    await updateOrReply(
      activity,
      buildTeamsNoticeCard(
        "Unknown action",
        "This attendance button is missing the employee or check-in / check-out intent.",
        "attention",
      ),
    );
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      teamsConversationId: true,
      teamsRemindersEnabled: true,
    },
  });

  if (!user) {
    await updateOrReply(
      activity,
      buildTeamsNoticeCard("Account not found", "This employee account no longer exists.", "attention"),
    );
    return;
  }

  const conversationId = activityConversationId(activity);
  if (!user.teamsConversationId || user.teamsConversationId !== conversationId) {
    await updateOrReply(
      activity,
      buildTeamsNoticeCard(
        "Not authorised",
        "This button can only be used from your own Teams chat with the Attendance bot.",
        "attention",
      ),
    );
    return;
  }

  const result = await recordTelegramAttendance({
    employeeId: userId,
    intent,
    origin: "teams",
  });

  await updateOrReply(
    activity,
    buildAttendanceResultCard(result.success, result.message),
  );
}

async function handleReviewAction(
  activity: TeamsActivity,
  value: Record<string, unknown>,
) {
  const action = value.action === "approve" ? "approve" : value.action === "reject" ? "reject" : null;
  const scope = value.scope === "perm" ? "perm" : value.scope === "corr" ? "corr" : null;
  const id = typeof value.id === "string" ? value.id.trim() : "";

  if (!action || !scope || !id) {
    await updateOrReply(
      activity,
      buildTeamsNoticeCard("Unknown action", "The approval card is missing its action or request id.", "attention"),
    );
    return;
  }

  const kind = scope === "perm" ? "permission" : "correction";
  const expected = getTeamsChannelConfig(kind);
  const conversationId = activityConversationId(activity);

  if (!expected || expected.conversationId !== conversationId) {
    await updateOrReply(
      activity,
      buildTeamsNoticeCard(
        "Not authorised",
        `This approval card is not from the configured Teams ${kind} conversation.`,
        "attention",
      ),
    );
    return;
  }

  if (scope === "perm") {
    const result = await reviewPermissionRequest({
      id,
      action,
      actorName: actorName(activity),
    });

    if (result.ok === false) {
      await updateOrReply(
        activity,
        buildTeamsNoticeCard("Request not updated", result.error, "warning"),
      );
      return;
    }

    await updateOrReply(activity, buildPermissionCard(result.card));
    return;
  }

  const result = await reviewAttendanceCorrection({
    id,
    action,
    actorName: actorName(activity),
  });

  if (result.ok === false) {
    await updateOrReply(
      activity,
      buildTeamsNoticeCard("Request not updated", result.error, "warning"),
    );
    return;
  }

  await updateOrReply(activity, buildCorrectionCard(result.card));
}

async function handleMessage(activity: TeamsActivity) {
  const value = readActionValue(activity.value);
  const action = typeof value.action === "string" ? value.action : "";

  if (action === "attendance") {
    await handleAttendanceAction(activity, value);
    return;
  }

  if (action === "approve" || action === "reject") {
    await handleReviewAction(activity, value);
    return;
  }

  const text = (activity.text || "").trim();

  const startMatch = /^\/(?:start|connect)(?:@\w+)?\s+(\S+)/i.exec(text);
  if (startMatch) {
    await handleStartCommand(activity, startMatch[1]);
    return;
  }

  if (/^\/stop(?:@\w+)?\b/i.test(text)) {
    await handleStopCommand(activity);
    return;
  }

  if (/^\/status(?:@\w+)?\b/i.test(text)) {
    await handleStatusCommand(activity);
    return;
  }

  if (text.startsWith("/")) {
    await handleHelp(activity);
    return;
  }

  // A plain message in a personal chat gets a short welcome/help card. Channel
  // conversations are ignored unless explicitly addressed with a command.
  await handleHelp(activity);
}

/** Health / setup check. */
export async function GET() {
  const credentialsConfigured = Boolean(
    (process.env.MICROSOFT_APP_ID || "").trim() &&
      (process.env.MICROSOFT_APP_PASSWORD || "").trim(),
  );

  return jsonResponse({
    ok: true,
    endpoint: "/api/v1/teams/webhook",
    enabled: isTeamsEnabled(),
    credentialsConfigured,
    tenantConfigured: Boolean((process.env.MICROSOFT_APP_TENANT_ID || "").trim()),
    webhookSecretConfigured: Boolean(process.env.TEAMS_WEBHOOK_SECRET),
    targets: {
      attendance: Boolean(getTeamsChannelConfig("attendance")),
      correction: Boolean(getTeamsChannelConfig("correction")),
      permission: Boolean(getTeamsChannelConfig("permission")),
    },
  });
}

export async function POST(request: Request) {
  let activity: TeamsActivity;
  try {
    activity = (await request.json()) as TeamsActivity;
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON." }, 400);
  }

  const auth = await authenticate(request, activity);
  if (auth.ok === false) {
    console.warn("[teams-webhook] Rejected activity:", auth.error);
    return jsonResponse({ ok: false, error: "Unauthorized." }, 401);
  }

  try {
    if (activity.type === "conversationUpdate") {
      await handleConversationUpdate(activity);
    } else if (activity.type === "message") {
      await handleMessage(activity);
    } else if (activity.type === "installationUpdate") {
      console.info("[teams-webhook] installationUpdate", {
        action: (activity as { action?: string }).action,
        conversationId: activityConversationId(activity),
        serviceUrl: activityServiceUrl(activity),
      });
    }
  } catch (error) {
    console.error("[teams-webhook] Failed to process activity:", error);
  }

  // Always acknowledge accepted activities so Bot Framework does not retry them.
  return jsonResponse({ ok: true });
}
