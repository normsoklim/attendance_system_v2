// src/app/api/v1/attendance/auto-checkout/route.ts
// Automatic end-of-day check-out for employees who forgot to check out.
//
// This endpoint is meant to be called by a cron scheduler (Vercel Cron, an
// external cron service, a systemd timer, ...). It runs the auto check-out job
// which, from 20:00 Phnom Penh time (AUTO_CHECKOUT_AT_TIME), records an
// END_OF_DAY_OUT event (method = AUTO, i.e. checkout source AUTO) stamped at
// the scheduled end-of-day time (17:00) for every eligible employee who has a
// valid afternoon check-in but never checked out. Before 20:00 the check-out
// stays PENDING and nothing is created, so a manual check-out keeps its real
// time. Employees without an afternoon check-in are never auto-checked-out.
//
// The job is idempotent: calling it repeatedly on the same day is a no-op for
// anyone who already has an end-of-day check-out.
//
// Auth: send header  Authorization: Bearer <CRON_SECRET>.  When CRON_SECRET is
// unset the endpoint is open (dev mode), matching the absent-detection route.

import { NextResponse } from "next/server";
import { runAutoCheckout } from "@/server/modules/attendance/auto-checkout.service";

export const dynamic = "force-dynamic";

/** Verify the cron request is authorized (same scheme as absent-detection). */
function verifyCronAuth(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return true; // Dev mode: no secret configured.
  const authHeader = request.headers.get("authorization");
  return authHeader === `Bearer ${cronSecret}`;
}

export async function GET(request: Request) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const result = await runAutoCheckout();
    return NextResponse.json(result);
  } catch (error) {
    console.error("[auto-checkout] GET failed:", error);
    return NextResponse.json(
      { error: "Auto check-out run failed." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  // Allow POST as well for cron services that use POST.
  return GET(request);
}