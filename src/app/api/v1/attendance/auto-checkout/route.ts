// src/app/api/v1/attendance/auto-checkout/route.ts
// Automatic check-out for employees who forgot to scan.
//
// This endpoint is called by a cron scheduler (Vercel Cron, an external cron
// service, a systemd timer, ...). It runs ONE of two independent jobs, chosen
// by the `phase` query parameter:
//
//   ?phase=lunch    (default before 17:00)  -> runLunchAutoCheckout()
//   ?phase=evening  (default from 17:00)    -> runAutoCheckout()
//
// The phase is inferred from the current Phnom Penh time when the parameter is
// omitted, so a single cron entry still works. The two Vercel cron entries in
// vercel.json pass it explicitly:
//
//   0 7  * * 1-5   -> 14:00 Phnom Penh  -> ?phase=lunch
//   0 13 * * 1-5   -> 20:00 Phnom Penh  -> ?phase=evening
//
// LUNCH (14:00):
//   Only employees with a valid morning check-in. If no lunch check-out was
//   recorded by 14:00, the system records 12:00. No morning check-in means no
//   lunch check-out at all.
//
// EVENING (20:00):
//   Only employees with a valid afternoon check-in. If no end-of-day check-out
//   was recorded by 20:00, the system records 17:00 and calculates short hours
//   from that recorded 17:00 value (not from 20:00).
//
// Both jobs are idempotent: calling them repeatedly on the same day is a no-op
// for anyone who already has the corresponding event.
//
// Auth: send header  Authorization: Bearer <CRON_SECRET>.  When CRON_SECRET is
// unset the endpoint is open (dev mode), matching the absent-detection route.

import { NextResponse } from "next/server";
import { runAutoCheckout } from "@/server/modules/attendance/auto-checkout.service";
import { runLunchAutoCheckout } from "@/server/modules/attendance/lunch-auto-checkout.service";
import { getPhnomPenhMinutes } from "@/server/modules/attendance/utils/phnomPenhTime";

export const dynamic = "force-dynamic";

/** Phnom Penh time (minutes) from which the evening job is the default. */
const EVENING_PHASE_FROM_MINUTES = 17 * 60; // 17:00

type AutoCheckoutPhase = "lunch" | "evening";

/** Verify the cron request is authorized (same scheme as absent-detection). */
function verifyCronAuth(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return true; // Dev mode: no secret configured.
  const authHeader = request.headers.get("authorization");
  return authHeader === `Bearer ${cronSecret}`;
}

/**
 * Resolve which job to run.
 *
 * An explicit `?phase=lunch|evening` always wins. Otherwise the phase is
 * inferred from the Phnom Penh clock: before 17:00 the lunch job runs, from
 * 17:00 the evening job runs. This keeps a single cron entry working while
 * still allowing the two explicit entries in vercel.json.
 */
function resolvePhase(request: Request): AutoCheckoutPhase {
  const requested = new URL(request.url).searchParams.get("phase");
  if (requested === "lunch" || requested === "evening") {
    return requested;
  }
  return getPhnomPenhMinutes() >= EVENING_PHASE_FROM_MINUTES
    ? "evening"
    : "lunch";
}

export async function GET(request: Request) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const phase = resolvePhase(request);

  try {
    const result =
      phase === "lunch"
        ? await runLunchAutoCheckout()
        : await runAutoCheckout();

    return NextResponse.json({ phase, ...result });
  } catch (error) {
    console.error(`[auto-checkout] ${phase} run failed:`, error);
    return NextResponse.json(
      { phase, error: `Auto check-out (${phase}) run failed.` },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  // Allow POST as well for cron services that use POST.
  return GET(request);
}
