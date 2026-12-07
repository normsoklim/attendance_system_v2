// scripts/test-teams-review.mjs
//
// Sends a permission (leave) request and an attendance correction request to
// Teams, each with Approve / Reject Action.Submit buttons. Tapping a button
// posts back to /api/v1/teams/webhook which updates the request in the DB and
// replaces the card with the decision.
//
// Usage (from the qr-scan-attendance-v2 folder):
//   node scripts/test-teams-review.mjs permission
//   node scripts/test-teams-review.mjs correction
//   node scripts/test-teams-review.mjs both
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

function permissionCard() {
  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.5",
    body: [
      { type: "TextBlock", text: "🌴 Leave Request", weight: "Bolder", size: "Medium", color: "Accent" },
      { type: "FactSet", facts: [
        { title: "👤 Staff", value: "Test User" },
        { title: "🏷️ Type", value: "Annual Leave" },
        { title: "🗓️ Dates", value: "07 Dec 2026 → 09 Dec 2026 · 3 days" },
        { title: "💬 Reason", value: "Personal leave" },
      ] },
      { type: "TextBlock", text: "⏳ Awaiting review", isSubtle: true, spacing: "Medium" },
    ],
    actions: [
      { type: "Action.Submit", title: "✅ Approve", style: "positive", data: { action: "approve", scope: "perm", id: "test-perm-001" } },
      { type: "Action.Submit", title: "⛔️ Reject", style: "destructive", data: { action: "reject", scope: "perm", id: "test-perm-001" } },
    ],
    msteams: { width: "Full" },
    fallbackText: "Leave request — Test User — Approve / Reject",
  };
}

function correctionCard() {
  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.5",
    body: [
      { type: "TextBlock", text: "📝 Attendance Correction", weight: "Bolder", size: "Medium", color: "Accent" },
      { type: "FactSet", facts: [
        { title: "👤 Staff", value: "Test User" },
        { title: "📅 Date", value: "07 Dec 2026" },
        { title: "🌅 Check-in", value: "08:30" },
        { title: "🌙 Check-out", value: "17:30" },
        { title: "💬 Reason", value: "Forgot to scan" },
      ] },
      { type: "TextBlock", text: "⏳ Awaiting review", isSubtle: true, spacing: "Medium" },
    ],
    actions: [
      { type: "Action.Submit", title: "✅ Approve", style: "positive", data: { action: "approve", scope: "corr", id: "test-corr-001" } },
      { type: "Action.Submit", title: "⛔️ Reject", style: "destructive", data: { action: "reject", scope: "corr", id: "test-corr-001" } },
    ],
    msteams: { width: "Full" },
    fallbackText: "Attendance correction — Test User — Approve / Reject",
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

  const kind = (process.argv[2] || "both").toLowerCase();
  if (!["permission", "correction", "both"].includes(kind)) {
    console.error('Usage: node scripts/test-teams-review.mjs [permission|correction|both]');
    process.exit(1);
  }

  const appId = (process.env.MICROSOFT_APP_ID || "").trim();
  const appPassword = (process.env.MICROSOFT_APP_PASSWORD || "").trim();
  const tenantId = (process.env.MICROSOFT_APP_TENANT_ID || "").trim() || "botframework.com";

  const permConvId = (process.env.TEAMS_PERMISSION_CONVERSATION_ID || "").trim();
  const corrConvId = (process.env.TEAMS_CORRECTION_CONVERSATION_ID || "").trim();
  const serviceUrl = (process.env.TEAMS_SERVICE_URL || "").trim() || "https://smba.trafficmanager.net/teams";

  console.log("=== Teams permission/correction review test ===\n");
  console.log(`Permission conversation: ${permConvId ? permConvId.slice(0, 12) + "…" : "(missing)"}`);
  console.log(`Correction conversation: ${corrConvId ? corrConvId.slice(0, 12) + "…" : "(missing)"}\n`);

  if (!appId || !appPassword) {
    console.error("❌ MICROSOFT_APP_ID / MICROSOFT_APP_PASSWORD missing.");
    process.exit(1);
  }

  let token;
  try {
    token = await getBotToken(appId, appPassword, tenantId);
    console.log("✅ Bot Framework token obtained.\n");
  } catch (error) {
    console.error(`❌ Token failed: ${error.message}`);
    process.exit(2);
  }

  let sent = 0;

  if (kind === "permission" || kind === "both") {
    if (!permConvId) {
      console.error("⚠️  Skipping permission: TEAMS_PERMISSION_CONVERSATION_ID missing.\n");
    } else {
      try {
        const detail = await sendCard(serviceUrl, permConvId, token, permissionCard());
        console.log("✅ Permission card sent to Teams.");
        if (detail) console.log(`   response: ${detail}`);
        sent++;
      } catch (error) {
        console.error(`❌ Permission send failed: ${error.message}`);
      }
    }
  }

  if (kind === "correction" || kind === "both") {
    if (!corrConvId) {
      console.error("⚠️  Skipping correction: TEAMS_CORRECTION_CONVERSATION_ID missing.\n");
    } else {
      try {
        const detail = await sendCard(serviceUrl, corrConvId, token, correctionCard());
        console.log("✅ Correction card sent to Teams.");
        if (detail) console.log(`   response: ${detail}`);
        sent++;
      } catch (error) {
        console.error(`❌ Correction send failed: ${error.message}`);
      }
    }
  }

  console.log(`\n🎉 ${sent} card(s) sent. Check the Teams channels — each card shows Approve / Reject buttons.`);
  console.log("   Tapping a button updates the request in the DB and replaces the card with the decision.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});