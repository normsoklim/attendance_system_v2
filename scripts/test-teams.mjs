// scripts/test-teams.mjs
//
// End-to-end "is Microsoft Teams working?" check. Runs three independent layers
// and prints a clear PASS/FAIL for each so you know exactly how far the
// integration is set up:
//
//   1. CONFIG  — TEAMS_ENABLED + credentials + conversation ids present.
//   2. TOKEN   — the Entra app id/secret/tenant can mint a Bot Framework token
//                 (this is what proves Phase 1 app registration is correct).
//   3. SEND    — a real Adaptive Card is delivered to the configured
//                 conversation (this proves the Azure Bot + Teams channel +
//                 conversation id are wired — i.e. Phases 2–3).
//
// Usage (from the qr-scan-attendance-v2 folder):
//   node scripts/test-teams.mjs                 # config + token + send to attendance
//   node scripts/test-teams.mjs correction      # target the correction conversation
//   node scripts/test-teams.mjs permission      # target the permission conversation
//   node scripts/test-teams.mjs token-only      # stop after the token check (no send)
//
// Notes:
// - The SEND step only succeeds once the Azure Bot resource exists, its messaging
//   endpoint points at /api/v1/teams/webhook, the Teams channel is enabled, and
//   the bot has been added to the target channel (so the conversation id is real).
// - Secrets are never printed.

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

const DEFAULT_SERVICE_URL = "https://smba.trafficmanager.net/teams";
const SCOPE = "https://api.botframework.com/.default";
const CARD_CONTENT_TYPE = "application/vnd.microsoft.card.adaptive";

const CHANNEL_ENV = {
  attendance: "TEAMS_ATTENDANCE_CONVERSATION_ID",
  correction: "TEAMS_CORRECTION_CONVERSATION_ID",
  permission: "TEAMS_PERMISSION_CONVERSATION_ID",
};

function isEnabled() {
  const v = (process.env.TEAMS_ENABLED || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

function mask(value) {
  if (!value) return "(missing)";
  if (value.length <= 8) return "********";
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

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

function testCard() {
  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.5",
    body: [
      { type: "TextBlock", text: "✅ Microsoft Teams integration test", weight: "Bolder", size: "Medium", color: "Good" },
      { type: "TextBlock", text: "If you can see this card, the Attendance bot is correctly connected to Teams.", wrap: true, spacing: "Medium" },
      { type: "TextBlock", text: new Date().toISOString(), isSubtle: true, size: "Small", spacing: "Medium" },
    ],
    msteams: { width: "Full" },
    fallbackText: "Microsoft Teams integration test",
  };
}

async function sendCard(serviceUrl, conversationId, token) {
  const base = serviceUrl.replace(/\/+$/, "");
  const url = `${base}/v3/conversations/${encodeURIComponent(conversationId)}/activities`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "message",
      channelId: "msteams",
      summary: "Microsoft Teams integration test",
      attachments: [
        { contentType: CARD_CONTENT_TYPE, contentUrl: null, content: testCard() },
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

  const arg = (process.argv[2] || "attendance").toLowerCase();
  const tokenOnly = arg === "token-only";
  const kind = tokenOnly ? "attendance" : arg;

  console.log("=== Microsoft Teams integration test ===\n");

  // ---- Layer 1: CONFIG ----
  const appId = (process.env.MICROSOFT_APP_ID || "").trim();
  const appPassword = (process.env.MICROSOFT_APP_PASSWORD || "").trim();
  const tenantId = (process.env.MICROSOFT_APP_TENANT_ID || "").trim() || "botframework.com";
  const enabled = isEnabled();
  const convEnv = CHANNEL_ENV[kind];
  const conversationId = (process.env[convEnv] || "").trim();
  const serviceUrl = (process.env.TEAMS_SERVICE_URL || "").trim() || DEFAULT_SERVICE_URL;

  console.log("[1/3] CONFIG");
  console.log(`  TEAMS_ENABLED ............ ${enabled ? "✅ true" : "❌ false (set TEAMS_ENABLED=1)"}`);
  console.log(`  MICROSOFT_APP_ID ......... ${appId ? "✅ " + mask(appId) : "❌ missing"}`);
  console.log(`  MICROSOFT_APP_PASSWORD ... ${appPassword ? "✅ " + mask(appPassword) : "❌ missing"}`);
  console.log(`  MICROSOFT_APP_TENANT_ID .. ${tenantId ? "✅ " + mask(tenantId) : "❌ missing"}`);
  console.log(`  ${convEnv} ${conversationId ? "✅ " + mask(conversationId) : "❌ missing"}`);
  console.log(`  TEAMS_SERVICE_URL ........ ${serviceUrl}\n`);

  if (!appId || !appPassword) {
    console.error("❌ Cannot continue: MICROSOFT_APP_ID / MICROSOFT_APP_PASSWORD are required.");
    process.exit(1);
  }

  // ---- Layer 2: TOKEN ----
  console.log("[2/3] TOKEN (Entra app registration → Bot Framework)");
  let token;
  try {
    token = await getBotToken(appId, appPassword, tenantId);
    console.log("  ✅ Successfully obtained a Bot Framework access token.");
    console.log("     → Phase 1 (App registration) is correct.\n");
  } catch (error) {
    console.error(`  ❌ Failed to get a token: ${error.message}`);
    console.error("     → Check MICROSOFT_APP_ID / PASSWORD / TENANT_ID in .env.");
    console.error("     → The client secret may be wrong or expired (Entra → Certificates & secrets).\n");
    process.exit(2);
  }

  if (tokenOnly) {
    console.log("Stopped after token check (token-only).");
    return;
  }

  // ---- Layer 3: SEND ----
  console.log(`[3/3] SEND (deliver a test card to the '${kind}' conversation)`);
  if (!conversationId) {
    console.error(`  ⚠️  Skipped: ${convEnv} is empty.`);
    console.error("     → Add the bot to the Teams channel, read the conversation id from the");
    console.error("       setup card / server logs, and set it in .env.\n");
    process.exit(3);
  }

  try {
    const detail = await sendCard(serviceUrl, conversationId, token);
    console.log("  ✅ Card accepted by the Bot Framework service.");
    if (detail) console.log(`     response: ${detail}`);
    console.log("     → Check the Teams channel: the test card should appear there.");
    console.log("     → Phases 2–3 (Azure Bot + Teams channel) are working.\n");
    console.log("🎉 Teams integration is fully working end-to-end.");
  } catch (error) {
    console.error(`  ❌ Send failed: ${error.message}`);
    console.error("     Common causes:");
    console.error("     - Azure Bot resource not created / Teams channel not enabled (Phase 2).");
    console.error("     - Conversation id is not a real Bot Framework conversation (Phase 3).");
    console.error("     - TEAMS_SERVICE_URL is the wrong region (e.g. use .../apac/ or .../emea/).");
    console.error("     - The bot has not been added to that Teams channel yet.\n");
    process.exit(4);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});