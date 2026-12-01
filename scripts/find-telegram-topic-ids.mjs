// scripts/find-telegram-topic-ids.mjs
//
// Prints the topic (forum) thread ids inside your Telegram group so you can copy
// them into TELEGRAM_ATTENDANCE_TOPIC_ID / TELEGRAM_CORRECTION_TOPIC_ID /
// TELEGRAM_PERMISSION_TOPIC_ID in .env.
//
// A topic id is the message_thread_id Telegram attaches to messages posted in a
// topic. This script removes the webhook (getUpdates is blocked while a webhook
// is active), polls getUpdates while you post one message in EACH topic, prints
// the ids, then restores the webhook.
//
// Usage:
//   node scripts/find-telegram-topic-ids.mjs
//
// Then, when prompted, post a short message in each topic (e.g. "attendance",
// "correction", "permission") within the polling window. The group must be a
// forum with Topics enabled (Group Settings -> Topics -> On).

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
    // key = message_thread_id, value = { name, chatId, chatTitle }
    const topics = new Map();

    console.log("Post one message in EACH topic now (within 5 minutes)...\n");
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline) {
      const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=100&timeout=0`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data.ok) {
        for (const update of data.result ?? []) {
          const msg =
            update.message ||
            update.edited_message ||
            update.channel_post ||
            update.edited_channel_post;
          const threadId = msg?.message_thread_id;
          const chat = msg?.chat;
          if (threadId === undefined || !chat) continue; // main-thread message: no topic
          // The topic's name is only carried by the "topic created" service message.
          const name = msg?.forum_topic_created?.name;
          const existing = topics.get(threadId);
          if (!existing) {
            topics.set(threadId, {
              name: name || "(send a message in this topic to see its name)",
              chatId: chat.id,
              chatTitle: chat.title || chat.username || "",
            });
          } else if (name && existing.name.startsWith("(")) {
            existing.name = name;
          }
        }
      }
      await new Promise((r) => setTimeout(r, 2000));
    }

    if (topics.size === 0) {
      console.log("No topic messages found.");
      console.log("Make sure the group is a forum with Topics enabled, then post in each topic and re-run.");
      console.log("Current TELEGRAM_CHAT_ID in .env:", process.env.TELEGRAM_CHAT_ID);
      return;
    }

    console.log("Topics the bot has seen (copy each id into the matching *_TOPIC_ID):\n");
    const lines = [];
    for (const [threadId, info] of topics) {
      const line = `  message_thread_id=${threadId}  name=${info.name}  chat=${info.chatId} (${info.chatTitle})`;
      console.log(line);
      lines.push(line);
    }
    writeFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "..", "telegram-topic-ids.txt"),
      lines.join("\n") + "\n",
    );
    console.log("\nSaved to telegram-topic-ids.txt");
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
        console.log(
          "\nNote: webhook was removed and TELEGRAM_WEBHOOK_URL is not set, so it was NOT restored. Re-run setup-telegram-webhook.mjs.",
        );
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});