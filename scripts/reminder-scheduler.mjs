// scripts/reminder-scheduler.mjs
// Local scheduler for the "forgot to check-in / check-out" reminders.
//
// It runs forever and, on weekdays during working hours (Asia/Phnom_Penh),
// calls the missed-reminder endpoint on a fixed interval. The endpoint itself
// decides who actually missed an event and sends the Gmail + Telegram
// reminders, and it de-duplicates so nobody is reminded twice for the same
// event on the same day.
//
// Run it with:   node scripts/reminder-scheduler.mjs
// Or add an npm script (see package.json -> "reminders").
//
// Tunables (env, all optional):
//   REMINDER_BASE_URL     Base URL of the running app (default http://localhost:3000)
//   CRON_SECRET           Bearer secret, sent only if set (must match the app)
//   REMINDER_INTERVAL_MIN Minutes between runs (default 5)
//   REMINDER_START_HOUR   First hour to run, Phnom Penh time (default 8)
//   REMINDER_END_HOUR     Last hour to run, Phnom Penh time (default 18)
//
// This only triggers the app; the app must already be running (npm run dev or
// a production server). Keep this process alive (e.g. pm2, a Windows service,
// or just a terminal) for it to keep firing.

// Load the app's .env (same dir's parent) so CRON_SECRET etc. match the server.
// Node 20.6+ supports --env-file, but we do a tiny manual load to stay portable.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

try {
  const here = dirname(fileURLToPath(import.meta.url));
  const envPath = resolve(here, "..", ".env");
  for (const rawLine of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
} catch {
  // No .env found — rely on real environment variables only.
}

const BASE_URL =
  process.env.REMINDER_BASE_URL || "https://attendancesystemv2.vercel.app";
const ENDPOINT = `${BASE_URL}/api/v1/attendance/missed-reminder`;
// End-of-day auto check-out for employees who forgot to check out. The endpoint
// is idempotent and only acts after the company's end-of-day time, so it is
// safe to call on every tick.
const AUTO_CHECKOUT_ENDPOINT = `${BASE_URL}/api/v1/attendance/auto-checkout`;
const CRON_SECRET = process.env.CRON_SECRET;
const INTERVAL_MIN = Number(process.env.REMINDER_INTERVAL_MIN) || 5;
const START_HOUR = Number(process.env.REMINDER_START_HOUR) || 8;
const END_HOUR = Number(process.env.REMINDER_END_HOUR) || 18;
const TZ = "Asia/Phnom_Penh";

function nowInPhnomPenh() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    weekday: "short",
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return {
    weekday: v.weekday, // e.g. "Mon"
    hour: Number(v.hour),
    minute: Number(v.minute),
    label: `${v.year}-${v.month}-${v.day} ${v.hour}:${v.minute}`,
  };
}

function isRunWindow() {
  const { weekday, hour } = nowInPhnomPenh();
  const weekend = weekday === "Sat" || weekday === "Sun";
  if (weekend) return false;
  return hour >= START_HOUR && hour < END_HOUR;
}

async function fire() {
  const now = nowInPhnomPenh();
  if (!isRunWindow()) {
    console.log(`[${now.label}] outside run window (${START_HOUR}:00-${END_HOUR}:00, Mon-Fri). Skipping.`);
    return;
  }

  const headers = {};
  if (CRON_SECRET) headers.authorization = `Bearer ${CRON_SECRET}`;

  try {
    const res = await fetch(ENDPOINT, { headers, signal: AbortSignal.timeout(120000) });
    const text = await res.text();
    let summary = text;
    try {
      const j = JSON.parse(text);
      summary = `reminded=${j.reminded ?? "?"} ${j.message ?? ""}`.trim();
    } catch {
      // keep raw text
    }
    console.log(`[${now.label}] HTTP ${res.status} -> ${summary}`);
  } catch (error) {
    console.error(`[${now.label}] request failed:`, error?.message || error);
  }

  // Also trigger the end-of-day auto check-out. It self-skips before the
  // end-of-day time and is idempotent, so calling it on every tick is safe.
  try {
    const res = await fetch(AUTO_CHECKOUT_ENDPOINT, {
      headers,
      signal: AbortSignal.timeout(120000),
    });
    const text = await res.text();
    let summary = text;
    try {
      const j = JSON.parse(text);
      summary = `checkedOut=${j.checkedOut ?? "?"} ${j.message ?? ""}`.trim();
    } catch {
      // keep raw text
    }
    console.log(`[${now.label}] auto-checkout HTTP ${res.status} -> ${summary}`);
  } catch (error) {
    console.error(`[${now.label}] auto-checkout request failed:`, error?.message || error);
  }
}

function msUntilNextRun() {
  // Align to the next INTERVAL_MIN boundary in Phnom Penh time.
  const now = new Date();
  const ms = (INTERVAL_MIN * 60 * 1000) - (now.getTime() % (INTERVAL_MIN * 60 * 1000));
  return ms;
}

console.log(`[reminder-scheduler] started. endpoint=${ENDPOINT}`);
console.log(`[reminder-scheduler] window=${START_HOUR}:00-${END_HOUR}:00 ${TZ}, interval=${INTERVAL_MIN}min, auth=${CRON_SECRET ? "on" : "off"}`);

// Fire once on startup (if inside the window), then on each interval boundary.
fire();
setInterval(fire, INTERVAL_MIN * 60 * 1000);

// Keep the timer referenced (defensive; setInterval already keeps the loop alive).
void msUntilNextRun;