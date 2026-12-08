// src/app/api/v1/teams/webhook/route.ts
//
// Receives Microsoft Teams Bot Framework activities produced by Adaptive Card
// button taps (Approve / Reject on permission and correction cards).
//
//   perm:<approve|reject>:<leaveRequestId>   -> permission bot
//   corr:<approve|reject>:<correctionId>      -> correction bot
//
// The submitted data includes the Adaptive Card input values (e.g. permComment)
// merged into the data object, so a manager can type a comment before tapping
// Approve or Reject directly from Teams.

import { prisma } from "@/server/database/prisma";
import { reviewPermissionRequest } from "@/server/modules/chat-actions/review.service";

export const dynamic = "force-dynamic";

type TeamsActivity = {
  type: string;
  name?: string;
  value?: Record<string, unknown>;
  from?: { id: string; name?: string };
  timestamp?: string;
};

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function jsonError(message: string, status = 400) {
  return Response.json({ message }, { status });
}

async function handlePermissionSubmit(
  action: "approve" | "reject",
  id: string,
  value: Record<string, unknown>,
) {
  const actorName = (value.actorName as string) || "Teams";
  const managerComment = (value.permComment as string) || "";

  const result = await reviewPermissionRequest({
    id,
    action,
    actorName,
    managerComment,
  });

  if (!result.ok) {
    return jsonError((result as { error: string }).error, 400);
  }

  return jsonResponse({ ok: true, action, id });
}

export async function POST(request: Request) {
  let activity: TeamsActivity;
  try {
    activity = (await request.json()) as TeamsActivity;
  } catch {
    return jsonError("Invalid request body.", 400);
  }

  // Only handle Adaptive Card Action.Submit events.
  if (activity.type !== "event" && activity.type !== "invoke") {
    return jsonResponse({ ok: true });
  }

  if (activity.name !== "Action.Submit" || !activity.value) {
    return jsonResponse({ ok: true });
  }

  const value = activity.value as Record<string, unknown>;
  const scope = value.scope as string;
  const action = value.action as string;
  const id = value.id as string;

  if (!id || !scope || !action) {
    return jsonError("Missing scope, action, or id in card submission.", 400);
  }

  if (scope === "perm") {
    if (action !== "approve" && action !== "reject") {
      return jsonError("Invalid action for permission scope.", 400);
    }
    return handlePermissionSubmit(action, id, value);
  }

  if (scope === "corr") {
    if (action !== "approve" && action !== "reject") {
      return jsonError("Invalid action for correction scope.", 400);
    }
    return jsonError("Correction review via Teams webhook not yet implemented.", 501);
  }

  return jsonError("Unknown scope.", 400);
}
