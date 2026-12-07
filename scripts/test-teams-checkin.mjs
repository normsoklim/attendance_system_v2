// scripts/test-teams-checkin.mjs
//
// Sends a simple check-in / check-out attendance message to the Teams
// attendance conversation. Use this to verify the Teams push works end-to-end.
//
// Usage (from the qr-scan-attendance-v2 folder):
//   node scripts/test-teams-checkin.mjs check-in
//   node scripts/test-teams-checkin.mjs check-out
//
// Secrets are never printed.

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
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if (process.env[key] === undefined) process.env[key] = value;
      }
    } catch {
      // ignore missing file
    }
  }
}

const SCOPE = "https://api.botframework.com/.default";
const CARD_CONTENT_TYPE = "application/vnd.microsoft.card.adaptive";

async function getBotToken(appId, appPassword, tenantId) {
  const res = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: appId,
        client_secret: appPassword,
        scope: SCOPE,
      }),
      signal: AbortSignal.timeout(15000),
    },
  );
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`token endpoint ${res.status}: ${text.slice(0, 400)}`);
  }
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`token endpoint returned non-JSON: ${text.slice(0, 200)}`);
  }
  if (!json.access_token) throw new Error("no access_token in response");
  return json.access_token;
}

function testCheckinCard(intent) {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const timeStr = now.toTimeString().slice(0, 5);
  const label = intent === "check-in" ? "Check In" : "Check Out";
  const icon = intent === "check-in" ? "☀️" : "🌙";

  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.5",
    body: [
      { type: "TextBlock", text: `${icon} Attendance — ${label}`, weight: "Bolder", size: "Medium", color: "Good" },
      { type: "TextBlock", text: `Staff: Test User`, wrap: true, spacing: "Medium" },
      { type: "TextBlock", text: `When: ${timeStr} · ${dateStr}`, wrap: true, spacing: "Medium" },
      { type: "TextBlock", text: `Source: Manual test`, isSubtle: true, size: "Small", spacing: "Medium" },
    ],
    msteams: { width: "Full" },
    fallbackText: `Attendance ${label} — Test User`,
  };
}

async function sendCard(serviceUrl, conversationId, token, card) {
  const base = serviceUrl.replace(/\/+$/, "");
  const url = `${base}/v3/conversations/${encodeURIComponent(conversationId)}/activities`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "message",
      channelId: "msteams",
      summary: card.fallbackText,
      attachments: [
        { contentType: CARD_CONTENT_TYPE, contentUrl: null, content: card },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`send ${res.status}: ${text.slice(0, 500)}`);
  }
  return text.slice(0, 200);
}

async function main() {
  loadEnv();

  const intent = (process.argv[2] || "check-in").toLowerCase();
  if (intent !== "check-in" && intent !== "check-out") {
    console.error('Usage: node scripts/test-teams-checkin.mjs [check-in|check-out]');
    process.exit(1);
  }

  const appId = (process.env.MICROSOFT_APP_ID || "").trim();
  const appPassword = (process.env.MICROSOFT_APP_PASSWORD || "").trim();
  const tenantId = (process.env.MICROSOFT_APP_TENANT_ID || "").trim() || "botframework.com";
  const conversationId = (process.env.TEAMS_ATTENDANCE_CONVERSATION_ID || "").trim();
  const serviceUrl = (process.env.TEAMS_SERVICE_URL || "").trim() || "https://smba.trafficmanager.net/teams";

  console.log("=== Teams checkin/checkout test ===\n");
  console.log(`Intent: ${intent}`);
  console.log(`Conversation: ${conversationId ? conversationId.slice(0, 12) + "…" : "(missing)"}\n`);

  if (!appId || !appPassword) {
    console.error("❌ MICROSOFT_APP_ID / MICROSOFT_APP_PASSWORD missing.");
    process.exit(1);
  }
  if (!conversationId) {
    console.error("❌ TEAMS_ATTENDANCE_CONVERSATION_ID missing.");
    process.exit(1);
  }

  let token;
  try {
    token = await getBotToken(appId, appPassword, tenantId);
    console.log("✅ Bot Framework token obtained.");
  } catch (error) {
    console.error(`❌ Token failed: ${error.message}`);
    process.exit(2);
  }

  try {
    const detail = await sendCard(serviceUrl, conversationId, token, testCheckinCard(intent));
    console.log("✅ Checkin/checkout card sent to Teams.");
    if (detail) console.log(`   response: ${detail}`);
    console.log("\n🎉 Check the Teams Attendance channel — the message should appear there.");
  } catch (error) {
    console.error(`❌ Send failed: ${error.message}`);
    process.exit(3);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});