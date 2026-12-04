// src/app/api/v1/teams/connect/route.ts
//
// Microsoft Teams account connection.
//
//   GET    -> current connection status for the user
//   POST   -> generate a one-time Teams bot deep link (prefilled /start command)
//   DELETE -> disconnect Teams and stop reminders
//
// The actual linking happens when the employee opens the deep link, presses
// Send, and the Teams webhook validates the token (see
// src/app/api/v1/teams/webhook/route.ts).

import { NextResponse } from "next/server";
import { prisma } from "@/server/database/prisma";
import { getSessionUserId } from "@/server/modules/auth/session";
import {
  createTeamsLinkToken,
  getTeamsBotChatDeepLink,
  getTeamsBotId,
} from "@/server/modules/auth/teamsLink";
import { isTeamsEnabled } from "@/server/integrations/teams";

export const dynamic = "force-dynamic";

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ message: "Not authenticated." }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      teamsConversationId: true,
      teamsServiceUrl: true,
      teamsUserId: true,
      teamsTenantId: true,
      teamsLinkedAt: true,
      teamsReviewNeeded: true,
      teamsRemindersEnabled: true,
    },
  });

  if (!user) {
    return NextResponse.json({ message: "User not found." }, { status: 404 });
  }

  const configured = Boolean(getTeamsBotId());
  const connected =
    isTeamsEnabled() &&
    user.teamsRemindersEnabled &&
    Boolean(user.teamsConversationId && user.teamsServiceUrl);

  return NextResponse.json({
    connected,
    configured,
    enabled: isTeamsEnabled(),
    conversationId: user.teamsConversationId,
    linkedAt: user.teamsLinkedAt,
    tenantId: user.teamsTenantId,
    reviewNeeded: user.teamsReviewNeeded,
    remindersEnabled: user.teamsRemindersEnabled,
    botId: getTeamsBotId() || null,
    botChatLink: getTeamsBotChatDeepLink(),
  });
}

export async function POST() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ message: "Not authenticated." }, { status: 401 });
  }

  if (!isTeamsEnabled()) {
    return NextResponse.json(
      { message: "Microsoft Teams integration is disabled. Set TEAMS_ENABLED=1." },
      { status: 400 },
    );
  }

  const result = await createTeamsLinkToken(userId);
  if (result.ok === false) {
    return NextResponse.json({ message: result.error }, { status: 400 });
  }

  return NextResponse.json({
    deepLink: result.deepLink,
    token: result.token,
    expiresAt: result.expiresAt,
  });
}

export async function DELETE() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ message: "Not authenticated." }, { status: 401 });
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      teamsConversationId: null,
      teamsServiceUrl: null,
      teamsUserId: null,
      teamsTenantId: null,
      teamsLinkedAt: null,
      teamsReviewNeeded: false,
      teamsRemindersEnabled: false,
    },
  });

  await prisma.teamsLinkToken.updateMany({
    where: { userId, used: false },
    data: { used: true },
  });

  return NextResponse.json({ connected: false });
}
