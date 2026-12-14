// src/app/api/v1/attendance/work-schedule/route.ts
// Work schedule requests (afternoon-only shift).
//
// Employees request an afternoon-only shift for a specific day; an administrator
// (Admin / HR / Boss / Super Admin) approves or rejects it. Once approved, the
// day's effective work schedule becomes AFTERNOON_SHIFT so only afternoon
// attendance is expected (see getEffectiveWorkSchedule in the mobile service).
//
// POST   /api/v1/attendance/work-schedule  -> employee requests a schedule
// GET    /api/v1/attendance/work-schedule  -> list requests (own, or all for approvers)
// PATCH  /api/v1/attendance/work-schedule  -> approver approves/rejects a request

import { NextResponse } from "next/server";
import { CorrectionStatus, RoleName, WorkSchedule } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";
import { evaluateAttendanceRecord } from "@/server/modules/attendance/attendance-evaluation";
import { derivedAttendanceUpdate } from "@/server/modules/attendance/session-status";

export const dynamic = "force-dynamic";

/** Roles allowed to approve or reject work schedule requests. */
const APPROVER_ROLES: RoleName[] = [
  RoleName.ADMIN,
  RoleName.HR,
  RoleName.BOSS,
  RoleName.SUPER_ADMIN,
];

/** Today's date in Asia/Phnom_Penh as YYYY-MM-DD. */
function todayPhnomPenh(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Parse a YYYY-MM-DD string into Phnom Penh midnight; null when invalid. */
function parseWorkDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const parsed = new Date(`${value}T00:00:00+07:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function POST(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    let body: { workDate?: unknown; reason?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }

    const workDate = body.workDate === undefined ? parseWorkDate(todayPhnomPenh()) : parseWorkDate(body.workDate);
    if (!workDate) {
      return NextResponse.json({ error: "A valid workDate (YYYY-MM-DD) is required." }, { status: 400 });
    }

    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : null;

    // One request per employee per day: create or reset to PENDING.
    const scheduleRequest = await prisma.workScheduleRequest.upsert({
      where: { userId_workDate: { userId: user.id, workDate } },
      create: {
        userId: user.id,
        workDate,
        schedule: WorkSchedule.AFTERNOON_SHIFT,
        status: CorrectionStatus.PENDING,
        reason,
      },
      update: {
        schedule: WorkSchedule.AFTERNOON_SHIFT,
        status: CorrectionStatus.PENDING,
        reason,
        reviewedBy: null,
        reviewedAt: null,
      },
    });

    return NextResponse.json({ request: scheduleRequest }, { status: 201 });
  } catch (error) {
    console.error("[attendance/work-schedule] POST failed:", error);
    return NextResponse.json({ error: "Could not submit the schedule request." }, { status: 500 });
  }
}

export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const isApprover = user.role !== null && APPROVER_ROLES.includes(user.role);

    const requests = await prisma.workScheduleRequest.findMany({
      where: isApprover ? {} : { userId: user.id },
      orderBy: { workDate: "desc" },
      include: { user: { select: { id: true, name: true } } },
    });

    return NextResponse.json({ requests });
  } catch (error) {
    console.error("[attendance/work-schedule] GET failed:", error);
    return NextResponse.json({ error: "Could not load schedule requests." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (user.role === null || !APPROVER_ROLES.includes(user.role)) {
      return NextResponse.json(
        { error: "Only an administrator can approve or reject schedule requests." },
        { status: 403 }
      );
    }

    let body: { id?: unknown; status?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }

    const id = typeof body.id === "string" ? body.id : "";
    const status = body.status === "APPROVED" || body.status === "REJECTED" ? body.status : null;

    if (!id || !status) {
      return NextResponse.json(
        { error: "A request id and a status of APPROVED or REJECTED are required." },
        { status: 400 }
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.workScheduleRequest.findUnique({ where: { id } });
      if (!existing) return null;

      const result = await tx.workScheduleRequest.update({
        where: { id },
        data: {
          status: status as CorrectionStatus,
          reviewedBy: user.name,
          reviewedAt: new Date(),
        },
      });

      // On approval, apply the schedule to the day's attendance record so the
      // mobile flow immediately expects only afternoon attendance.
      if (status === "APPROVED") {
        // An AFTERNOON_SHIFT day has no morning or lunch session, so the derived
        // session statuses must be rebuilt with the new schedule — otherwise the
        // morning would stay PENDING/ABSENT and the day would look incomplete.
        const current = await tx.attendance.findUnique({
          where: { userId_workDate: { userId: existing.userId, workDate: existing.workDate } },
          select: {
            morningIn: true,
            lunchOut: true,
            afternoonIn: true,
            endOut: true,
          },
        });
        const scans = {
          morningIn: current?.morningIn ?? null,
          lunchOut: current?.lunchOut ?? null,
          afternoonIn: current?.afternoonIn ?? null,
          endOut: current?.endOut ?? null,
        };
        const evaluation = evaluateAttendanceRecord(scans, new Date(), {
          workSchedule: existing.schedule,
          workDate: existing.workDate,
        });

        await tx.attendance.upsert({
          where: { userId_workDate: { userId: existing.userId, workDate: existing.workDate } },
          create: {
            userId: existing.userId,
            workDate: existing.workDate,
            workSchedule: existing.schedule,
            ...derivedAttendanceUpdate(evaluation, scans),
          },
          update: {
            workSchedule: existing.schedule,
            ...derivedAttendanceUpdate(evaluation, scans),
          },
        });
      }

      return result;
    });

    if (!updated) {
      return NextResponse.json({ error: "Schedule request not found." }, { status: 404 });
    }

    return NextResponse.json({ request: updated });
  } catch (error) {
    console.error("[attendance/work-schedule] PATCH failed:", error);
    return NextResponse.json({ error: "Could not update the schedule request." }, { status: 500 });
  }
}