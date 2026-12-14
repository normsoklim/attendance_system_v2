// src/app/api/v1/staff/[id]/notification-preferences/route.ts
//
// Admin control over which reminder channels an employee receives.
//
//   GET   /api/v1/staff/:id/notification-preferences
//   PATCH /api/v1/staff/:id/notification-preferences
//         { "email": true, "telegram": false, "teams": true }
//
// The three channels are independent. Turning one off never affects the others,
// and a channel that is switched on but not connected is reported as
// `active: false` with a reason, so the admin UI can show "Telegram is on, but
// this employee has not connected the bot yet" instead of silently dropping
// reminders.
//
// Defaults: all three channels are ON for every employee. This endpoint only
// ever changes the preference flags — it never touches the connection data
// (chat ids, conversation references), which is owned by the connect flows.
//
// Access: HR and above (hr, admin, boss, super_admin), matching the other
// staff-management endpoints.

import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/server/database/prisma";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";
import {
  describeBlockReason,
  resolveReminderChannels,
} from "@/server/modules/notifications/notification-preferences";
import { logSecurityEvent } from "@/server/logging/security-logger";

export const dynamic = "force-dynamic";

const ADMIN_ROLES = new Set(["hr", "admin", "boss", "super_admin"]);

async function readSessionUser(): Promise<{ id: string; role: string } | null> {
  try {
    const cookieStore = await cookies();
    const cookie = cookieStore.get(SESSION_COOKIE_KEY);
    if (!cookie?.value) return null;
    const stored = JSON.parse(decodeURIComponent(cookie.value)) as {
      user?: { id: string; role: string };
    };
    if (!stored.user?.id) return null;
    return stored.user;
  } catch {
    return null;
  }
}

/** The columns the resolver needs, plus the display name. */
const PREFERENCE_SELECT = {
  id: true,
  name: true,
  email: true,
  emailRemindersEnabled: true,
  telegramChatId: true,
  telegramId: true,
  telegramRemindersEnabled: true,
  teamsConversationId: true,
  teamsServiceUrl: true,
  teamsRemindersEnabled: true,
} as const;

type PreferenceRow = {
  id: string;
  name: string;
  email: string | null;
  emailRemindersEnabled: boolean;
  telegramChatId: string | null;
  telegramId: string | null;
  telegramRemindersEnabled: boolean;
  teamsConversationId: string | null;
  teamsServiceUrl: string | null;
  teamsRemindersEnabled: boolean;
};

/** Shape the response so the admin UI does not have to re-derive anything. */
function toResponse(user: PreferenceRow) {
  const states = resolveReminderChannels(user);
  return {
    userId: user.id,
    name: user.name,
    channels: Object.values(states).map((state) => ({
      channel: state.channel,
      enabled: state.enabled,
      available: state.available,
      active: state.active,
      reason: state.reason,
      reasonLabel: describeBlockReason(state.reason),
    })),
  };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await readSessionUser();
  if (!actor) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }
  if (!ADMIN_ROLES.has(actor.role)) {
    return NextResponse.json({ message: "Forbidden." }, { status: 403 });
  }

  const { id } = await params;
  const user = await prisma.user.findUnique({
    where: { id },
    select: PREFERENCE_SELECT,
  });

  if (!user) {
    return NextResponse.json({ message: "User not found." }, { status: 404 });
  }

  return NextResponse.json(toResponse(user));
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await readSessionUser();
  if (!actor) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }
  if (!ADMIN_ROLES.has(actor.role)) {
    return NextResponse.json({ message: "Forbidden." }, { status: 403 });
  }

  const { id } = await params;

  let body: { email?: unknown; telegram?: unknown; teams?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
  }

  // Only accept booleans. An omitted key means "leave unchanged", which lets
  // the UI PATCH a single toggle without resending the other two.
  const data: {
    emailRemindersEnabled?: boolean;
    telegramRemindersEnabled?: boolean;
    teamsRemindersEnabled?: boolean;
  } = {};

  for (const [key, column] of [
    ["email", "emailRemindersEnabled"],
    ["telegram", "telegramRemindersEnabled"],
    ["teams", "teamsRemindersEnabled"],
  ] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") {
      return NextResponse.json(
        { message: `"${key}" must be a boolean.` },
        { status: 400 },
      );
    }
    data[column] = value;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json(
      { message: "Provide at least one of: email, telegram, teams." },
      { status: 400 },
    );
  }

  const existing = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true },
  });
  if (!existing) {
    return NextResponse.json({ message: "User not found." }, { status: 404 });
  }

  const updated = await prisma.user.update({
    where: { id },
    data,
    select: PREFERENCE_SELECT,
  });

  logSecurityEvent(
    "ROLE_CHANGED",
    {
      actorId: actor.id,
      ipAddress:
        request.headers.get("x-forwarded-for") ??
        request.headers.get("x-real-ip") ??
        null,
      userAgent: request.headers.get("user-agent") ?? undefined,
      metadata: {
        reason: "notification_preferences_updated",
        targetId: updated.id,
        targetName: updated.name,
        changes: data,
      },
    },
    { alert: false, priority: "low" },
  );

  return NextResponse.json({
    message: "Notification preferences updated.",
    ...toResponse(updated),
  });
}
