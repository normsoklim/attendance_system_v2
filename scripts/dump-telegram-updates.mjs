// scripts/dump-telegram-updates.mjs
//
// Dumps raw getUpdates for a bot so we can see exactly what it receives.
// Removes the webhook first (restores after), advances nothing (read-only peek).
//
// Usage: node scripts/dump-telegram-updates.mjs permission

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
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
        if (process.env[key] === undefined) process.env[key] = value;
      }
    } catch {}
  }
}

const BOTS = {
  attendance: "TELEGRAM_ATTENDANCE_BOT_TOKEN",
  correction: "TELEGRAM_CORRECTION_BOT_TOKEN",
  permission: "TELEGRAM_PERMISSION_BOT_TOKEN",
};

async function main() {
  loadEnv();
  const token = process.env[BOTS[process.argv[2]]];
  if (!token) { console.error("Unknown bot or missing token"); process.exit(1); }

  const wh = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`).then((r) => r.json());
  const hadWebhook = Boolean(wh.result?.url);
  if (hadWebhook) await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, { method: "POST" });

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=100&timeout=0`, { cache: "no-store" });
    const data = await res.json();
    console.log("update count:", data.result?.length ?? 0);
    for (const u of data.result ?? []) {
      const chat = (u.message || u.edited_message || u.channel_post || u.my_chat_member)?.chat;
      console.log(`#${u.update_id}`, u.message ? "message" : Object.keys(u)[1], "chat:", chat ? `${chat.id} (${chat.type}) ${chat.title || chat.first_name || ""}` : "n/a");
    }
  } finally {
    if (hadWebhook && process.env.TELEGRAM_WEBHOOK_URL) {
      const body = { url: process.env.TELEGRAM_WEBHOOK_URL };
      if (process.env.TELEGRAM_WEBHOOK_SECRET) body.secret_token = process.env.TELEGRAM_WEBHOOK_SECRET;
      await fetch(`https://api.telegram.org/bot${token}/setWebhook`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });