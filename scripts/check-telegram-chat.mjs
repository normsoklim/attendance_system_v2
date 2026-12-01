// scripts/check-telegram-chat.mjs
//
// Diagnostic: prints webhook info and getChat result for a bot + chat id.
//
// Usage:
//   node scripts/check-telegram-chat.mjs permission
//   node scripts/check-telegram-chat.mjs permission -1005312343609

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
      // ignore
    }
  }
}

const BOTS = {
  attendance: { tokenEnv: "TELEGRAM_ATTENDANCE_BOT_TOKEN", chatEnv: "TELEGRAM_ATTENDANCE_CHAT_ID" },
  correction: { tokenEnv: "TELEGRAM_CORRECTION_BOT_TOKEN", chatEnv: "TELEGRAM_CORRECTION_CHAT_ID" },
  permission: { tokenEnv: "TELEGRAM_PERMISSION_BOT_TOKEN", chatEnv: "TELEGRAM_PERMISSION_CHAT_ID" },
};

async function main() {
  loadEnv();
  const name = process.argv[2];
  const bot = BOTS[name];
  if (!bot) {
    console.error(`Unknown bot "${name}". Valid: ${Object.keys(BOTS).join(", ")}`);
    process.exit(1);
  }
  const token = process.env[bot.tokenEnv];
  const chatId = process.argv[3] || process.env[bot.chatEnv];

  const me = await fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json());
  console.log("Bot:", me.ok ? `@${me.result.username} (id ${me.result.id})` : me);

  const wh = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`).then((r) => r.json());
  console.log("Webhook:", JSON.stringify(wh.result));

  const chat = await fetch(`https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(chatId)}`).then((r) => r.json());
  if (chat.ok) {
    console.log(`getChat ${chatId}: OK -> type=${chat.result.type} title=${chat.result.title || ""}`);
  } else {
    console.log(`getChat ${chatId}: FAILED -> ${chat.error_code}: ${chat.description}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});