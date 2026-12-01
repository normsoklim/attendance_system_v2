// scripts/test-telegram-bots.mjs
//
// Sends a short test message to each of the three notification bots
// (attendance / correction / permission) using the token + chat id from .env.
//
// Usage:
//   node scripts/test-telegram-bots.mjs            # test all three
//   node scripts/test-telegram-bots.mjs attendance # test one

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

const BOTS = [
  { name: "attendance", label: "🌅 Attendance", tokenEnv: "TELEGRAM_ATTENDANCE_BOT_TOKEN", chatEnv: "TELEGRAM_ATTENDANCE_CHAT_ID" },
  { name: "correction", label: "📝 Correction", tokenEnv: "TELEGRAM_CORRECTION_BOT_TOKEN", chatEnv: "TELEGRAM_CORRECTION_CHAT_ID" },
  { name: "permission", label: "🌴 Permission", tokenEnv: "TELEGRAM_PERMISSION_BOT_TOKEN", chatEnv: "TELEGRAM_PERMISSION_CHAT_ID" },
];

async function sendTest(bot) {
  const token = process.env[bot.tokenEnv];
  const chatId = process.env[bot.chatEnv];

  if (!token || !chatId) {
    console.log(`- ${bot.name}: SKIPPED (${!token ? bot.tokenEnv : bot.chatEnv} not set)`);
    return;
  }

  const text = `${bot.label} <b>Test message</b>\n<blockquote>✅ Your bot is connected and working.</blockquote>`;

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
      }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    if (data.ok) {
      console.log(`- ${bot.name}: ✅ sent to chat ${chatId}`);
    } else {
      console.error(`- ${bot.name}: ❌ failed (${data.error_code}: ${data.description})`);
    }
  } catch (error) {
    console.error(`- ${bot.name}: ❌ threw:`, error?.message || error);
  }
}

async function main() {
  loadEnv();
  const only = process.argv[2];
  const targets = only ? BOTS.filter((b) => b.name === only) : BOTS;

  if (targets.length === 0) {
    console.error(`Unknown bot "${only}". Valid: ${BOTS.map((b) => b.name).join(", ")}`);
    process.exit(1);
  }

  console.log("Sending test messages:");
  for (const bot of targets) {
    await sendTest(bot);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});