// scripts/find-bot-chat-id.mjs
//
// Discovers the current chat IDs a specific notification bot has seen, so you
// can copy the new (supergroup) id into the matching *_CHAT_ID in .env.
//
// A plain group that gets "upgraded to a supergroup" gets a NEW id that starts
// with "-100"; the old id no longer works (Telegram returns
// "group chat was upgraded to a supergroup chat"). Run this, send a message in
// the group while it polls, then copy the new id.
//
// Usage:
//   node scripts/find-bot-chat-id.mjs permission
//   node scripts/find-bot-chat-id.mjs attendance
//   node scripts/find-bot-chat-id.mjs correction
//
// getUpdates is blocked while a webhook is active, so this temporarily removes
// the webhook, reads updates, then restores it.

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
  if (!token) {
    console.error(`Missing ${bot.tokenEnv} in .env`);
    process.exit(1);
  }

  const hadWebhook = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`, { cache: "no-store" })
    .then((r) => r.json())
    .then((d) => Boolean(d.result?.url));

  if (hadWebhook) {
    await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, { method: "POST" });
    console.log("Temporarily removed webhook to read updates...\n");
  }

  try {
    const seen = new Map();
    let offset = 0;

    console.log(`Send a message in the ${name} supergroup now (within 60s)...\n`);
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline && seen.size === 0) {
      const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=100&timeout=0&offset=${offset}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data.ok) {
        for (const update of data.result ?? []) {
          // Advance the offset so updates are confirmed/consumed and won't repeat.
          offset = update.update_id + 1;
          const msg =
            update.message ||
            update.edited_message ||
            update.channel_post ||
            (update.my_chat_member && update.my_chat_member.chat);
          const chat = msg?.chat;
          // Only keep group / supergroup / channel chats (skip private chats).
          if (chat && chat.type !== "private") seen.set(chat.id, chat);
        }
      }
      if (seen.size === 0) await new Promise((r) => setTimeout(r, 2000));
    }

    if (seen.size === 0) {
      console.log("No group chats found. Make sure the bot is in the supergroup and post a message there while this runs.");
      console.log(`Current ${bot.chatEnv} in .env:`, process.env[bot.chatEnv]);
      return;
    }

    console.log("Group chats the bot has seen (copy the supergroup id into .env):\n");
    for (const chat of seen.values()) {
      const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || "";
      const isSupergroup = chat.id.toString().startsWith("-100");
      console.log(`  id=${chat.id}  type=${chat.type}${isSupergroup ? " (supergroup)" : ""}  name=${title}`);
    }
  } finally {
    if (hadWebhook) {
      const url = process.env.TELEGRAM_WEBHOOK_URL;
      const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
      const body = { url: url || "" };
      if (secret) body.secret_token = secret;
      if (url) {
        await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        console.log("\nWebhook restored.");
      } else {
        console.log("\nNote: webhook was removed and TELEGRAM_WEBHOOK_URL is not set, so it was NOT restored. Re-run setup-telegram-webhook.mjs.");
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});