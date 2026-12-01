// scripts/find-chat-bg.mjs
//
// Background-friendly chat id finder. Removes the webhook, then polls getUpdates
// for up to 90s so you can send a message in the group during that window. Writes
// the discovered chat ids to telegram-chat-ids.txt and restores the webhook.
//
// Usage:
//   node scripts/find-chat-bg.mjs

import { readFileSync, writeFileSync } from "node:fs";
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

async function main() {
  loadEnv();
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.error("Missing TELEGRAM_BOT_TOKEN in .env");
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
    console.log("Send a message in your Telegram group/channel now (within 5 minutes)...\n");
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline && seen.size === 0) {
      const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=100&timeout=0`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data.ok) {
        for (const update of data.result ?? []) {
          const msg = update.message || update.edited_message || update.channel_post || update.my_chat_member?.chat;
          const chat = msg?.chat;
          if (chat) seen.set(chat.id, chat);
        }
      }
      if (seen.size === 0) await new Promise((r) => setTimeout(r, 2000));
    }

    if (seen.size === 0) {
      console.log("No chats found. Send a message in the group during the window and re-run.");
      console.log("Current TELEGRAM_CHAT_ID in .env:", process.env.TELEGRAM_CHAT_ID);
      return;
    }

    console.log("Chats the bot has seen (copy the right id into TELEGRAM_CHAT_ID):\n");
    const lines = [];
    for (const chat of seen.values()) {
      const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || "";
      const isSupergroup = chat.id.toString().startsWith("-100");
      const line = `  id=${chat.id}  type=${chat.type}${isSupergroup ? " (supergroup)" : ""}  name=${title}`;
      console.log(line);
      lines.push(line);
    }
    writeFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "telegram-chat-ids.txt"), lines.join("\n") + "\n");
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
        console.log("\nNote: webhook was removed and TELEGRAM_WEBHOOK_URL is not set, so it was NOT restored.");
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});