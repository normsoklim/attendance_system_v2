// scripts/test-telegram-topics.mjs
//
// Sends ONE test message to a single topic so you can confirm routing works.
// Reads TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID from .env, and takes the topic
// id as a command-line argument.
//
// Usage:
//   node scripts/test-telegram-topics.mjs <topicId>
// Examples:
//   node scripts/test-telegram-topics.mjs 38   # attendance topic
//   node scripts/test-telegram-topics.mjs 39   # correction topic
//   node scripts/test-telegram-topics.mjs 40   # permission topic
//
// Open your Telegram group and check that the test card appears in that topic.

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

// Map a topic id to a friendly label, purely for the test card text. Built after
// loadEnv() so the ids from .env are available.
function knownTopics() {
  return {
    [process.env.TELEGRAM_ATTENDANCE_TOPIC_ID]: { label: "Attendance", icon: "🌅" },
    [process.env.TELEGRAM_CORRECTION_TOPIC_ID]: { label: "Correction", icon: "📝" },
    [process.env.TELEGRAM_PERMISSION_TOPIC_ID]: { label: "Permission", icon: "🌴" },
  };
}

async function main() {
  loadEnv();

  const arg = process.argv[2];
  const threadId = arg ? Number(arg) : NaN;
  if (!Number.isFinite(threadId)) {
    console.error("Usage: node scripts/test-telegram-topics.mjs <topicId>");
    console.error("Example: node scripts/test-telegram-topics.mjs 39");
    process.exit(1);
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error("Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID in .env");
    process.exit(1);
  }

  const meta = knownTopics()[threadId] ?? { label: "Test", icon: "🔔" };
  const text = `${meta.icon} <b>${meta.label} test</b>\n<blockquote>Topic routing works — message_thread_id=${threadId}</blockquote>`;

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      message_thread_id: threadId,
      disable_web_page_preview: true,
    }),
  });
  const data = await res.json().catch(() => ({}));

  if (res.ok && data.ok) {
    console.log(`Sent ${meta.label} test to topic ${threadId} (message_id=${data.result?.message_id}).`);
    console.log("Check that topic in your Telegram group.");
  } else {
    console.error(`FAILED for topic ${threadId} (${data.error_code ?? res.status}: ${data.description ?? "unknown error"}).`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});