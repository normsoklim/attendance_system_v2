// One-off test: send a SICK LEAVE permission card to the Microsoft Teams
// permission channel using the same Bot Framework flow as the app.
//
// This mirrors the fixed buildPermissionCard() output for a sick-leave request
// whose certificate is an image: a square-cornered (style "Default", never
// "Person"/circle) Medium thumbnail in a labelled "Medical certificate"
// section, with a top-level "View document" Action.OpenUrl for full size.
// (Action.OpenUrl must not be placed inside `body` — Teams rejects that.)
//
// Usage: node scripts/test-teams-sick-leave.cjs

require("dotenv").config({ path: ".env" });

const DEFAULT_SERVICE_URL = "https://smba.trafficmanager.net/teams";
const BOT_FRAMEWORK_SCOPE = "https://api.botframework.com/.default";
const CARD_CONTENT_TYPE = "application/vnd.microsoft.card.adaptive";

function env(name) {
  return (process.env[name] || "").trim();
}

function textBlock(text, options = {}) {
  return { type: "TextBlock", text, wrap: true, ...options };
}

function fact(title, value) {
  return { title, value };
}

function card(body, actions, fallbackText) {
  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.5",
    body,
    ...(actions && actions.length > 0 ? { actions } : {}),
    msteams: { width: "Full" },
    ...(fallbackText ? { fallbackText } : {}),
  };
}

// Mirrors buildPermissionCard() for a sick-leave request with an image document.
function buildSickLeaveCard() {
  const message = {
    id: "test-sick-leave-0001",
    staffName: "Test Staff (Sick Leave)",
    leaveType: "sick",
    days: 2,
    fromDate: "2026-12-09",
    toDate: "2026-12-10",
    returnDate: "2026-12-11",
    reason: "testing",
    documentUrl: "https://adaptivecards.io/content/camels.jpg",
  };

  const facts = [
    fact("Staff", message.staffName),
    fact("Type", "Sick Leave (SL)"),
    fact("Dates", `${message.fromDate} → ${message.toDate} · ${message.days} days`),
    fact("Return", message.returnDate),
    fact("Reason", message.reason),
  ];

  const body = [
    textBlock("Sick Leave Request", { weight: "Bolder", size: "Medium" }),
    { type: "Container", items: [{ type: "FactSet", facts }] },
  ];

  const documentActions = [];
  if (message.documentUrl && message.leaveType === "sick") {
    const isImage = /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(
      message.documentUrl.split("?")[0],
    );
    body.push({
      type: "Container",
      style: "emphasis",
      items: [
        textBlock("Medical certificate", {
          weight: "Bolder",
          size: "Small",
          spacing: "Medium",
        }),
        isImage
          ? {
              type: "Image",
              url: message.documentUrl,
              alt: "Sick leave medical certificate",
              style: "Default",
              size: "Medium",
              horizontalAlignment: "Left",
              spacing: "Small",
              selectAction: {
                type: "Action.OpenUrl",
                url: message.documentUrl,
              },
            }
          : textBlock("Attached document", {
              size: "Small",
              isSubtle: true,
              spacing: "Small",
            }),
      ],
    });
    documentActions.push({
      type: "Action.OpenUrl",
      title: "View document",
      url: message.documentUrl,
    });
  }

  body.push(textBlock("Awaiting review", { isSubtle: true, spacing: "Medium" }));

  body.push(
    textBlock("Comment (optional)", {
      size: "Small",
      isSubtle: true,
      spacing: "Medium",
    }),
    {
      type: "Input.Text",
      id: "managerComment",
      placeholder: "Add a comment...",
      maxLength: 250,
      spacing: "Small",
    },
  );

  const actions = [
    {
      type: "Action.Submit",
      title: "Approve",
      style: "positive",
      data: { action: "approve", scope: "perm", id: message.id },
    },
    {
      type: "Action.Submit",
      title: "Reject",
      style: "destructive",
      data: { action: "reject", scope: "perm", id: message.id },
    },
    ...documentActions,
  ];

  return card(body, actions, `Leave request — ${message.staffName}`);
}

async function getToken() {
  const appId = env("MICROSOFT_APP_ID");
  const appPassword = env("MICROSOFT_APP_PASSWORD");
  const tenantId = env("MICROSOFT_APP_TENANT_ID") || "botframework.com";

  if (!appId || !appPassword) {
    throw new Error("Missing MICROSOFT_APP_ID / MICROSOFT_APP_PASSWORD in .env");
  }

  const res = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: appId,
        client_secret: appPassword,
        scope: BOT_FRAMEWORK_SCOPE,
      }),
    },
  );

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Token request failed: ${res.status} ${detail.slice(0, 300)}`);
  }

  const json = await res.json();
  if (!json.access_token) throw new Error("No access_token in token response");
  return json.access_token;
}

async function main() {
  const conversationId = env("TEAMS_PERMISSION_CONVERSATION_ID");
  if (!conversationId) {
    throw new Error("TEAMS_PERMISSION_CONVERSATION_ID is not set in .env");
  }
  const serviceUrl = (
    env("TEAMS_PERMISSION_SERVICE_URL") ||
    env("TEAMS_SERVICE_URL") ||
    DEFAULT_SERVICE_URL
  ).replace(/\/+$/, "");

  const token = await getToken();
  const sickCard = buildSickLeaveCard();

  const url = `${serviceUrl}/v3/conversations/${encodeURIComponent(
    conversationId,
  )}/activities`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: "message",
      channelId: "msteams",
      summary: "Leave request — Test Staff (Sick Leave)",
      attachments: [
        {
          contentType: CARD_CONTENT_TYPE,
          contentUrl: null,
          content: sickCard,
        },
      ],
    }),
  });

  const text = await res.text().catch(() => "");
  if (!res.ok) {
    console.error(`FAILED: Teams send returned ${res.status}`);
    console.error(text.slice(0, 800));
    process.exit(1);
  }

  console.log("SUCCESS: sick-leave card sent to Teams permission channel.");
  console.log("Response:", text.slice(0, 400));
}

main().catch((err) => {
  console.error("ERROR:", err.message);
  process.exit(1);
});
