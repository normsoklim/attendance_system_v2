#!/usr/bin/env node
// scripts/reminder-scheduler.mjs
// Standalone attendance scheduler for local / self-hosted use.
//
// Vercel deployments use the crons in vercel.json instead. This script exists
// for environments without a platform cron (a dev machine, a VPS, a systemd
// timer) and calls the same endpoints on a fixed interval.
//
// It drives three jobs, all in Asia/Phnom_Penh:
//
//   missed-reminder   every tick inside 08:00–20:00
//   auto-checkout     ?phase=lunch    once, at/after 14:00
//   auto-checkout     ?phase=evening  once, at/after 20:00
//
// The API enforces every window itself, but the scheduler also skips
// out-of-window ticks so it does not make pointless HTTP requests all night.
// The two auto-checkout jobs are fired at most once per day (tracked in
// memory), because they are idempotent but there is no reason to re-run them.
//
// Usage:
//   npm run reminders
//
// Environment:
//   NEXT_PUBLIC_APP_URL   Base URL of the app (default http://localhost:3000)
//   CRON_SECRET           Bearer token for the endpoints (optional in dev)
//   REMINDER_INTERVAL_MS  Poll interval in ms (default 30 minutes)

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
const CRON_SECRET = process.env.CRON_SECRET || "";
const INTERVAL_MS = Number(process.env.REMINDER_INTERVAL_MS || 30 * 60 * 1000);

const REMINDER_ENDPOINT = `${APP_URL}/api/v1/attendance/missed-reminder`;
const AUTO_CHECKOUT_ENDPOINT = `${APP_URL}/api/v1/attendance/auto-checkout`;

/** Reminder window, in minutes since midnight (Asia/Phnom_Penh). */
const WINDOW_START = 8 * 60; // 08:00
const WINDOW_END = 20 * 60; // 20:00

/** Automatic check-out times, in minutes since midnight (Asia/Phnom_Penh). */
const LUNCH_AUTO_CHECKOUT_AT = 14 * 60; // 14:00
const EVENING_AUTO_CHECKOUT_AT = 20 * 60; // 20:00

/** Current Phnom Penh time as minutes since midnight. */
function phnomPenhMinutes(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Phnom_Penh",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return Number(parts.hour) * 60 + Number(parts.minute);
}

/** Current Phnom Penh weekday name. */
function phnomPenhWeekday(date = new Date()) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    weekday: "long",
  }).format(date);
}

/** Current Phnom Penh date as YYYY-MM-DD, used to reset the once-per-day flags. */
function phnomPenhDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function isWeekend(weekday) {
  return weekday === "Saturday" || weekday === "Sunday";
}

function timestamp() {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Phnom_Penh",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date());
}

/** Once-per-day guards for the two automatic check-out jobs. */
const firedOn = { lunch: null, evening: null };

function shouldFire(phase, minutes, threshold) {
  const today = phnomPenhDate();
  if (firedOn[phase] === today) return false;
  if (minutes < threshold) return false;
  firedOn[phase] = today;
  return true;
}

function authHeaders() {
  const headers = { "Content-Type": "application/json" };
  if (CRON_SECRET) headers.Authorization = `Bearer ${CRON_SECRET}`;
  return headers;
}

async function callJob(label, url) {
  try {
    const response = await fetch(url, { method: "POST", headers: authHeaders() });
    const body = await response.text();

    if (!response.ok) {
      console.error(`[${timestamp()}] ${label} failed (${response.status}): ${body}`);
      return;
    }

    console.log(`[${timestamp()}] ${label} OK: ${body}`);
  } catch (error) {
    console.error(`[${timestamp()}] ${label} error:`, error?.message || error);
  }
}

async function runOnce() {
  const minutes = phnomPenhMinutes();
  const weekday = phnomPenhWeekday();

  if (isWeekend(weekday)) {
    console.log(`[${timestamp()}] ${weekday} — not a working day. Skipping.`);
    return;
  }

  // 1. Automatic lunch check-out (14:00, once per day).
  if (shouldFire("lunch", minutes, LUNCH_AUTO_CHECKOUT_AT)) {
    await callJob("Lunch auto check-out", `${AUTO_CHECKOUT_ENDPOINT}?phase=lunch`);
  }

  // 2. Automatic evening check-out (20:00, once per day).
  if (shouldFire("evening", minutes, EVENING_AUTO_CHECKOUT_AT)) {
    await callJob("Evening auto check-out", `${AUTO_CHECKOUT_ENDPOINT}?phase=evening`);
  }

  // 3. Missed-scan reminders (every tick inside the window).
  if (minutes < WINDOW_START || minutes > WINDOW_END) {
    console.log(`[${timestamp()}] Outside the reminder window (08:00–20:00). Skipping reminders.`);
    return;
  }

  await callJob("Reminder run", REMINDER_ENDPOINT);
}

console.log(`Attendance scheduler started — ${APP_URL}`);
console.log(
  `Reminder window: 08:00–20:00 · lunch auto check-out: 14:00 · evening auto check-out: 20:00 (Asia/Phnom_Penh)`,
);
console.log(`Interval: ${Math.round(INTERVAL_MS / 60000)} min`);

// Run immediately, then on the interval.
runOnce();
setInterval(runOnce, INTERVAL_MS);
