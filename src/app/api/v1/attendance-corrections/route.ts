// src/app/api/v1/attendance-corrections/route.ts

import { RoleName } from "@prisma/client";
import { dateTimeInCambodia, listCorrections } from "@/server/modules/attendance-corrections/correctionData";
import { applyCorrection } from "@/server/modules/attendance-corrections/applyCorrection";
import { validateCorrectionInput } from "@/server/modules/attendance-corrections/validation";
import { prisma } from "@/server/database/prisma";
import {
  sendCorrectionAlert,
  sendCorrectionReviewAlert,
} from "@/server/integrations/notifications";

export const dynamic = "force-dynamic";

function jsonError(message: string, status = 400) {
  return Response.json({ message }, { status });
}

function getUserRoleName(user: { userRoles: { role: { name: RoleName } }[] } | null): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

async function correctionSnapshot() {
  return { corrections: await listCorrections() };
}

export async function GET() {
  return Response.json(await listCorrections());
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = validateCorrectionInput(body);
    if (parsed.ok === false) return jsonError(parsed.error);

    const {
      staffId,
      date,
      requestedCheckIn,
      requestedLunchOut,
      requestedAfternoonIn,
      requestedCheckOut,
      returnTime,
      reason,
    } = parsed.value;

    const staff = await prisma.user.findUnique({
      where: { id: staffId },
      include: { profile: true, userRoles: { include: { role: true } } },
    });
    if (!staff) return jsonError("Staff not found.", 404);
    const staffRoleName = getUserRoleName(staff);
    // Any user with an assigned role can be corrected (staff, intern, boss,
    // HR, admin, super admin) — only unassigned ("not yet role") accounts
    // and users without a role row are excluded.
    if (!staffRoleName || staffRoleName === RoleName.NOT_YET_ROLE) {
      return jsonError("Staff not found.", 404);
    }

    // Correcting another user's check-in/out times ("on behalf of") is only
    // allowed for super admin, admin, HR and boss. The actor's role is
    // verified against the database (not just the role string in the body).
    const actorId = typeof body.actorId === "string" ? body.actorId.trim() : "";
    if (actorId && actorId !== staffId) {
      const actor = await prisma.user.findUnique({
        where: { id: actorId },
        include: { userRoles: { include: { role: true } } },
      });
      const actorRoleName = getUserRoleName(actor);
      if (
        actorRoleName !== RoleName.SUPER_ADMIN &&
        actorRoleName !== RoleName.ADMIN &&
        actorRoleName !== RoleName.HR &&
        actorRoleName !== RoleName.BOSS
      ) {
        return jsonError(
          "Only super admin, admin, HR or boss can correct another user's attendance.",
          403,
        );
      }
    } else if (!actorId && typeof body.actorRole === "string" && body.actorRole) {
      // Legacy clients that only send a role string: accept the same
      // privileged roles the review (PATCH) endpoint accepts.
      if (
        body.actorRole !== "boss" &&
        body.actorRole !== "hr" &&
        body.actorRole !== "admin" &&
        body.actorRole !== "super_admin"
      ) {
        return jsonError(
          "Only super admin, admin, HR or boss can correct another user's attendance.",
          403,
        );
      }
    }

    // Prevent stacking multiple pending requests for the same staff member & date.
    //
    // The insert is conditional (INSERT ... SELECT ... WHERE NOT EXISTS) and atomic,
    // so two concurrent submissions (e.g. a rapid double-click or the same request
    // arriving twice) can never create two rows or fire two Telegram alerts: only the
    // single winning insert returns a row, and only that path sends the notification.
    const id = crypto.randomUUID();
    const inserted = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "AttendanceCorrection" (
        id,
        "userId",
        date,
        "requestedCheckIn",
        "requestedLunchOut",
        "requestedAfternoonIn",
        "requestedCheckOut",
        "returnTime",
        reason,
        status,
        "createdAt",
        "updatedAt"
      )
      SELECT
        ${id},
        ${staffId},
        ${dateTimeInCambodia(date)},
        ${requestedCheckIn ? dateTimeInCambodia(date, requestedCheckIn) : null},
        ${requestedLunchOut ? dateTimeInCambodia(date, requestedLunchOut) : null},
        ${requestedAfternoonIn ? dateTimeInCambodia(date, requestedAfternoonIn) : null},
        ${requestedCheckOut ? dateTimeInCambodia(date, requestedCheckOut) : null},
        ${returnTime || null},
        ${reason},
        'PENDING'::"CorrectionStatus",
        NOW(),
        NOW()
      WHERE NOT EXISTS (
        SELECT 1 FROM "AttendanceCorrection"
        WHERE "userId" = ${staffId}
          AND date = ${dateTimeInCambodia(date)}
          AND status = 'PENDING'::"CorrectionStatus"
      )
      RETURNING id
    `;

    // A row already existed for this date (a duplicate submission): do NOT notify.
    if (inserted.length === 0) {
      return jsonError("A pending correction already exists for this date.", 409);
    }

    // Notify Telegram + Teams (best-effort — never fail the save if a channel is
    // down). Only the request that actually inserted the row reaches here, so a
    // duplicate submission never sends a second message. The leave-bot only
    // polls for the button taps and does NOT post the alert
    // (EXTERNAL_SEND_ALERTS=0), so this is the single message.
    try {
      await sendCorrectionAlert({
        id,
        staffName: staff.profile?.name || staff.name,
        date,
        requestedCheckIn,
        requestedLunchOut,
        requestedAfternoonIn,
        requestedCheckOut,
        reason,
      });
    } catch (notifyError) {
      console.error("[attendance-corrections] notification failed:", notifyError);
    }

    const { corrections } = await correctionSnapshot();
    return Response.json({ corrections }, { status: 201 });
  } catch (error) {
    console.error("[attendance-corrections] POST failed:", error);
    const message = error instanceof Error ? error.message : "Correction request failed.";
    return jsonError(message, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as {
      id?: string;
      status?: "approved" | "rejected";
      actorRole?: string;
      actorName?: string;
      managerComment?: string;
    };

    if (
      body.actorRole !== "boss" &&
      body.actorRole !== "hr" &&
      body.actorRole !== "admin" &&
      body.actorRole !== "super_admin"
    ) {
      return jsonError("Only boss, HR, admin or super admin can review correction requests.", 403);
    }
    if (!body.id || (body.status !== "approved" && body.status !== "rejected")) {
      return jsonError("Valid correction id and status are required.");
    }

    // Guard against double-review: a request may only be actioned while pending.
    const current = await prisma.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM "AttendanceCorrection" WHERE id = ${body.id} LIMIT 1
    `;
    if (current.length === 0) return jsonError("Correction request not found.", 404);
    if (current[0].status !== "PENDING") {
      return jsonError("This request has already been reviewed.", 409);
    }

    if (body.status === "approved") {
      const applied = await applyCorrection({
        id: body.id,
        actorName: body.actorName,
        managerComment: body.managerComment,
      });
      if (applied) return jsonError(applied.error, applied.status);
    }

    await prisma.$executeRaw`
      UPDATE "AttendanceCorrection"
      SET
        status = ${body.status.toUpperCase()}::"CorrectionStatus",
        "managerComment" = ${body.managerComment?.trim() || null},
        "reviewedBy" = ${body.actorName || body.actorRole},
        "reviewedAt" = NOW(),
        "updatedAt" = NOW()
      WHERE id = ${body.id}
    `;

    // Notify Telegram + Teams of the review outcome (approved / rejected).
    try {
      const reviewed = await prisma.$queryRaw<Array<{
        date: Date;
        requestedCheckIn: Date | null;
        requestedLunchOut: Date | null;
        requestedAfternoonIn: Date | null;
        requestedCheckOut: Date | null;
        reason: string;
        staffName: string | null;
        userName: string | null;
      }>>`
        SELECT c.date, c."requestedCheckIn", c."requestedLunchOut", c."requestedAfternoonIn", c."requestedCheckOut", c.reason,
               p.name AS "staffName", u.name AS "userName"
        FROM "AttendanceCorrection" c
        JOIN "User" u ON u.id = c."userId"
        LEFT JOIN "Profile" p ON p."userId" = c."userId"
        WHERE c.id = ${body.id}
        LIMIT 1
      `;

      const row = reviewed[0];
      if (row) {
        const timeFmt = new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Phnom_Penh",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        });
        const dateFmt = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Phnom_Penh",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        });

        await sendCorrectionReviewAlert({
          staffName: row.staffName || row.userName || "Staff",
          date: dateFmt.format(row.date),
          requestedCheckIn: row.requestedCheckIn ? timeFmt.format(row.requestedCheckIn) : undefined,
          requestedLunchOut: row.requestedLunchOut ? timeFmt.format(row.requestedLunchOut) : undefined,
          requestedAfternoonIn: row.requestedAfternoonIn ? timeFmt.format(row.requestedAfternoonIn) : undefined,
          requestedCheckOut: row.requestedCheckOut ? timeFmt.format(row.requestedCheckOut) : undefined,
          reason: row.reason,
          status: body.status,
          reviewedBy: body.actorName || body.actorRole,
          managerComment: body.managerComment?.trim() || undefined,
        });
      }
    } catch (notifyError) {
      console.error("[attendance-corrections] review notification failed:", notifyError);
    }

    const { corrections } = await correctionSnapshot();
    return Response.json({ corrections });
  } catch (error) {
    console.error("[attendance-corrections] PATCH failed:", error);
    const message = error instanceof Error ? error.message : "Correction update failed.";
    return jsonError(message, 500);
  }
}
