// scripts/setup-telegram-webhook.mjs
//
// One-time helper to register (or update) the Telegram webhook that receives the
// Approve / Reject inline-button taps.
//
// All three notification bots share the SAME webhook endpoint, so this registers
// the webhook for each configured bot (attendance / correction / permission).
// In practice only the correction + permission bots emit buttons, but registering
// all three is harmless and keeps the setup uniform.
//
// Usage:
//   node scripts/setup-telegram-webhook.mjs https://your-public-host/api/v1/telegram/webhook
//
// Or set TELEGRAM_WEBHOOK_URL in .env and run:
//   node scripts/setup-telegram-webhook.mjs
//
// Notes:
// - Telegram requires a PUBLIC HTTPS URL (a LAN IP or http://localhost will NOT work).
//   Use a tunnel (ngrok / cloudflared) for local testing, or your deployed domain.
// - The secret token is read from TELEGRAM_WEBHOOK_SECRET and is sent by Telegram
//   on every callback so the route can verify the request is genuine.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

function loadEnv() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  for (const file of [".env.local", ".env"]) {
    try {
      const content = readFileSync(resolve(root, file), "utf8");
      for (const line of content.split(/\r?\n/)) {
        const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
        if (!match) continue;
        const key = match[1];
        let value = match[2].trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1);
        }
        if (process.env[key] === undefined) process.env[key] = value;
      }
    } catch {
      // ignore missing file
    }
  }
}

// The bots that can receive inline-button taps. Map each to its token env var.
//   attendance / correction / permission -> Approve / Reject taps
//   reminder -> the 1:1 "Check in" / "Check out" button on attendance reminders
//   security -> Approve / Reject taps on new-user registration alerts
const BOTS = [
  { name: "attendance", tokenEnv: "TELEGRAM_ATTENDANCE_BOT_TOKEN" },
  { name: "correction", tokenEnv: "TELEGRAM_CORRECTION_BOT_TOKEN" },
  { name: "permission", tokenEnv: "TELEGRAM_PERMISSION_BOT_TOKEN" },
  { name: "reminder", tokenEnv: "TELEGRAM_REMINDER_TOKEN" },
  { name: "security", tokenEnv: "TELEGRAM_SECURITY_ALERT_TOKEN" },
];

async function registerBot(bot, url, secret) {
  const token = process.env[bot.tokenEnv];
  if (!token) {
    console.log(`- ${bot.name}: skipped (${bot.tokenEnv} not set)`);
    return;
  }

  const body = { url };
  if (secret) body.secret_token = secret;

  const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();

  if (!data.ok) {
    console.error(`- ${bot.name}: setWebhook failed:`, data);
    return;
  }

  console.log(`- ${bot.name}: webhook registered -> ${url}`);
}

async function main() {
  loadEnv();

  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const url = process.argv[2] || process.env.TELEGRAM_WEBHOOK_URL;

  if (!url) {
    console.error("Provide the public HTTPS webhook URL, e.g.:\n  node scripts/setup-telegram-webhook.mjs https://your-host/api/v1/telegram/webhook");
    process.exit(1);
  }
  if (!url.startsWith("https://")) {
    console.error("Telegram requires an https:// URL. Use a tunnel or your deployed HTTPS domain.");
    process.exit(1);
  }

  console.log(`Registering webhook for notification bots (${url}):`);
  for (const bot of BOTS) {
    await registerBot(bot, url, secret);
  }

  // Show current webhook info per configured bot.
  for (const bot of BOTS) {
    const token = process.env[bot.tokenEnv];
    if (!token) continue;
    const info = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
    console.log(`Current webhook info (${bot.name}):`, await info.json());
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});