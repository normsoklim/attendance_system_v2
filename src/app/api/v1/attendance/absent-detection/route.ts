// src/app/api/v1/attendance/absent-detection/route.ts
// Automatic absent detection at 09:00 Phnom Penh time.
// This endpoint should be called by a cron scheduler (e.g., Vercel Cron, external cron).
// Cron expression: 0 9 * * 1-5 (09:00, Monday-Friday, Asia/Phnom_Penh)

import { NextResponse } from "next/server";
import { prisma } from "@/server/database/prisma";
import { AttendanceStatus, RoleName, UserRole, WorkSchedule } from "@prisma/client";
import { sendAttendanceAlert } from "@/server/integrations/notifications";
import { isKhmerNonWorkingHoliday } from "@/server/modules/attendance/utils/attendanceData";
import { evaluateAttendanceRecord } from "@/server/modules/attendance/attendance-evaluation";
import { derivedAttendanceUpdate } from "@/server/modules/attendance/session-status";
import { LUNCH_WINDOW_END_MINUTES } from "@/server/modules/attendance/utils/attendanceAction";
import { resolveEffectiveWorkSchedule } from "@/server/modules/attendance/effectiveWorkSchedule";

export const dynamic = "force-dynamic";

/**
 * Verify the cron request is authorized.
 * Checks for a cron secret header to prevent unauthorized access.
 */
function verifyCronAuth(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return true; // If no secret configured, allow (dev mode)

  const authHeader = request.headers.get("authorization");
  return authHeader === `Bearer ${cronSecret}`;
}

function getPhnomPenhDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function getPhnomPenhWeekday(): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh", weekday: "long",
  }).format(new Date());
}

function isWorkingDay(weekday: string, workingDays: string): boolean {
  const dayMap: Record<string, number> = {
    Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 0,
  };
  const dayNumber = dayMap[weekday] ?? 0;
  const days = workingDays.split(",").map(Number);
  return days.includes(dayNumber);
}

/** Parse an "HH:mm" schedule value into minutes since midnight. */
function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export async function GET(request: Request) {
  // Verify cron authorization
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const currentDate = getPhnomPenhDate();
    const weekday = getPhnomPenhWeekday();

    // Get the active schedule
    const schedule = await prisma.companySchedule.findFirst({
      where: { isActive: true },
    });

    if (!schedule) {
      return NextResponse.json(
        { error: "No active company schedule configured." },
        { status: 500 }
      );
    }

    // Check if today is a working day
    if (!isWorkingDay(weekday, schedule.workingDays)) {
      return NextResponse.json({
        message: `${weekday} is not a working day. Skipping absent detection.`,
        processed: 0,
        absent: 0,
      });
    }

    // Skip absent detection on Khmer public holidays & lunar events
    // (religious/traditional). These are treated as non-working days.
    const holiday = isKhmerNonWorkingHoliday(currentDate);
    if (holiday) {
      return NextResponse.json({
        message: `${holiday.nameEn || holiday.nameKm} is a public holiday / lunar event. Skipping absent detection.`,
        date: currentDate,
        weekday,
        processed: 0,
        absent: 0,
      });
    }

    // Get all active employees (staff, hr, not_yet_role)
    const staffRoleNames = [RoleName.STAFF, RoleName.HR, RoleName.NOT_YET_ROLE];

    const users = await prisma.user.findMany({
      where: {
        userRoles: {
          some: {
            role: {
              name: { in: staffRoleNames as RoleName[] },
            },
          },
        },
      },
      include: {
        userRoles: { include: { role: true } },
        attendances: {
          where: {
            workDate: new Date(`${currentDate}T00:00:00+07:00`),
          },
          include: { events: true },
        },
        leaveRequests: {
          where: {
            status: "APPROVED",
            startDate: { lte: new Date(`${currentDate}T23:59:59+07:00`) },
            endDate: { gte: new Date(`${currentDate}T00:00:00+07:00`) },
          },
        },
        profile: {
          select: { workSchedule: true },
        },
        workScheduleRequests: {
          where: {
            workDate: new Date(`${currentDate}T00:00:00+07:00`),
            status: "APPROVED",
          },
        },
      },
    });

    let absentCount = 0;
    let processedCount = 0;

    for (const user of users) {
      processedCount++;

      const existingAttendance = user.attendances[0];
      const workSchedule: WorkSchedule = resolveEffectiveWorkSchedule({
        approvedRequest: user.workScheduleRequests[0]?.schedule,
        attendanceSchedule: existingAttendance?.workSchedule,
        profileSchedule: user.profile?.workSchedule,
      });

      // Afternoon-shift employees are not expected at the 09:00 cutoff, so
      // never mark them absent in the morning.
      if (workSchedule === WorkSchedule.AFTERNOON_SHIFT) continue;

      // Skip if already has an attendance record for today
      if (existingAttendance) {
        // Check if they have a morning check-in. A check-in can be recorded either
        // as a MORNING_IN event row (QR / quick / face flows) OR only on the legacy
        // `morningIn` timestamp field (older check-in flow that does not write an
        // event row). Both mean the employee has checked in, so both must be
        // honoured here — otherwise a staff member who checked in during the
        // morning is wrongly flipped to ABSENT at the 09:00 cutoff.
        const hasMorningIn =
          !!existingAttendance.morningIn ||
          existingAttendance.events.some((e) => e.eventType === "MORNING_IN");
        if (hasMorningIn) continue; // Already checked in

        // Sessions are independent (Rule 3): a valid afternoon check-in makes
        // the overall daily status PRESENT even when the morning was missed.
        // Never (re)mark such a record ABSENT — e.g. when this cron is re-run
        // later in the day. The morning session stays ABSENT (derived from
        // the missing morningIn scan); no morning scan is fabricated.
        const hasAfternoonIn =
          !!existingAttendance.afternoonIn ||
          existingAttendance.events.some((e) => e.eventType === "AFTERNOON_IN");
        if (hasAfternoonIn) {
          if (existingAttendance.status === AttendanceStatus.ABSENT) {
            // Rebuild the derived columns too: the morning session stays ABSENT
            // while the afternoon session is PRESENT (Rule 3).
            const scans = {
              morningIn: existingAttendance.morningIn,
              lunchOut: existingAttendance.lunchOut,
              afternoonIn: existingAttendance.afternoonIn,
              endOut: existingAttendance.endOut,
            };
            const evaluation = evaluateAttendanceRecord(scans, new Date(), {
              morningCloseMinutes: timeToMinutes(schedule.lunchCheckOutTime),
              lunchCloseMinutes: LUNCH_WINDOW_END_MINUTES,
              afternoonCloseMinutes: timeToMinutes(schedule.endOfDayCheckOutTime),
              absentDetectionMinutes: timeToMinutes(schedule.absentDetectionTime),
              lateAfterMinutes: timeToMinutes(schedule.lateAfter),
              workSchedule,
              workDate: new Date(`${currentDate}T00:00:00+07:00`),
            });
            await prisma.attendance.update({
              where: { id: existingAttendance.id },
              data: {
                status: AttendanceStatus.PRESENT,
                ...derivedAttendanceUpdate(evaluation, scans),
              },
            });
          }
          continue;
        }
        // If no morning check-in but record exists, mark absent
        if (existingAttendance.status !== AttendanceStatus.ABSENT) {
          // Persist the derived session statuses so the ABSENT morning session is
          // recorded on its own column instead of only on the daily status.
          const scans = {
            morningIn: existingAttendance.morningIn,
            lunchOut: existingAttendance.lunchOut,
            afternoonIn: existingAttendance.afternoonIn,
            endOut: existingAttendance.endOut,
          };
          const evaluation = evaluateAttendanceRecord(scans, new Date(), {
            morningCloseMinutes: timeToMinutes(schedule.lunchCheckOutTime),
            lunchCloseMinutes: LUNCH_WINDOW_END_MINUTES,
            afternoonCloseMinutes: timeToMinutes(schedule.endOfDayCheckOutTime),
            absentDetectionMinutes: timeToMinutes(schedule.absentDetectionTime),
            lateAfterMinutes: timeToMinutes(schedule.lateAfter),
            workSchedule,
            workDate: new Date(`${currentDate}T00:00:00+07:00`),
          });
          await prisma.attendance.update({
            where: { id: existingAttendance.id },
            data: {
              status: AttendanceStatus.ABSENT,
              workSchedule,
              note: existingAttendance.note
                ? `${existingAttendance.note} · Auto absent - no check-in after 09:00 cutoff.`
                : "Auto absent - no check-in after 09:00 cutoff.",
              ...derivedAttendanceUpdate(evaluation, scans),
            },
          });
          absentCount++;

          // Send Telegram notification to admin
          sendAttendanceAlert({
            action: "morningIn",
            staffName: user.name,
            time: "09:00",
            date: currentDate,
            status: "absent",
            note: "Auto absent - no morning check-in by 09:00 cutoff.",
            source: "auto",
          }).catch((err) => {
            console.error("[absent-detection] Telegram notification failed:", err);
          });
        }
        continue;
      }

      // Skip if on approved leave
      if (user.leaveRequests.length > 0) continue;

      // Create absent attendance record. The four session statuses are derived
      // from the (empty) scan set so the row is consistent with every other
      // writer: morning ABSENT, lunch NOT_ELIGIBLE, afternoon ABSENT/PENDING,
      // evening NOT_ELIGIBLE.
      const absentScans = {
        morningIn: null,
        lunchOut: null,
        afternoonIn: null,
        endOut: null,
      };
      const absentEvaluation = evaluateAttendanceRecord(absentScans, new Date(), {
        morningCloseMinutes: timeToMinutes(schedule.lunchCheckOutTime),
        lunchCloseMinutes: LUNCH_WINDOW_END_MINUTES,
        afternoonCloseMinutes: timeToMinutes(schedule.endOfDayCheckOutTime),
        absentDetectionMinutes: timeToMinutes(schedule.absentDetectionTime),
        lateAfterMinutes: timeToMinutes(schedule.lateAfter),
        workSchedule,
        workDate: new Date(`${currentDate}T00:00:00+07:00`),
      });
      await prisma.attendance.create({
        data: {
          user: {
            connect: { id: user.id },
          },
          workDate: new Date(`${currentDate}T00:00:00+07:00`),
          workSchedule,
          status: AttendanceStatus.ABSENT,
          note: "Auto absent - no morning check-in by 09:00 cutoff.",
          ...derivedAttendanceUpdate(absentEvaluation, absentScans),
        },
      });
      absentCount++;

      // Send Telegram notification to admin
      sendAttendanceAlert({
        action: "morningIn",
        staffName: user.name,
        time: "09:00",
        date: currentDate,
        status: "absent",
        note: "Auto absent - no morning check-in by 09:00 cutoff.",
        source: "auto",
      }).catch((err) => {
        console.error("[absent-detection] Telegram notification failed:", err);
      });
    }

    return NextResponse.json({
      message: "Absent detection completed.",
      date: currentDate,
      weekday,
      processed: processedCount,
      absent: absentCount,
    });
  } catch (error) {
    console.error("[absent-detection] GET failed:", error);
    return NextResponse.json(
      { error: "Absent detection failed." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  // Allow POST as well for cron services that use POST
  return GET(request);
}
