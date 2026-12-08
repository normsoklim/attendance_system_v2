// src/server/integrations/teams/teams.client.ts
//
// Minimal Bot Framework REST client for Microsoft Teams. We intentionally do
// not pull in the full botbuilder SDK: outbound messages are a single
// OAuth2 client-credentials token + POST/PUT to the conversation activities
// endpoint, and inbound activities are handled in the webhook route.
//
// Required environment:
//   MICROSOFT_APP_ID
//   MICROSOFT_APP_PASSWORD
//   MICROSOFT_APP_TENANT_ID   (optional; defaults to botframework.com)
//   TEAMS_ENABLED=1
//
// Per-notification target:
//   TEAMS_ATTENDANCE_CONVERSATION_ID / TEAMS_CORRECTION_... / TEAMS_PERMISSION_...
//   TEAMS_SERVICE_URL (optional; captured service URL is preferred)
//
// All values are server-only and must never be exposed with NEXT_PUBLIC_.

import "server-only";
import type { TeamsAdaptiveCard } from "./teams.card";

const DEFAULT_SERVICE_URL = "https://smba.trafficmanager.net/teams";
const BOT_FRAMEWORK_SCOPE = "https://api.botframework.com/.default";
const CARD_CONTENT_TYPE = "application/vnd.microsoft.card.adaptive";

export type TeamsChannelKind = "attendance" | "correction" | "permission";

export type TeamsChannelConfig = {
  conversationId: string;
  serviceUrl: string;
};

const CHANNEL_ENV: Record<
  TeamsChannelKind,
  { conversationId: string; serviceUrl: string }
> = {
  attendance: {
    conversationId: "TEAMS_ATTENDANCE_CONVERSATION_ID",
    serviceUrl: "TEAMS_ATTENDANCE_SERVICE_URL",
  },
  correction: {
    conversationId: "TEAMS_CORRECTION_CONVERSATION_ID",
    serviceUrl: "TEAMS_CORRECTION_SERVICE_URL",
  },
  permission: {
    conversationId: "TEAMS_PERMISSION_CONVERSATION_ID",
    serviceUrl: "TEAMS_PERMISSION_SERVICE_URL",
  },
};

/** True when the Teams integration is switched on. */
export function isTeamsEnabled(): boolean {
  const value = (process.env.TEAMS_ENABLED || "").trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

/**
 * Validate and normalise a Bot Framework service URL.
 *
 * The service URL is used as the base URI for outbound requests, so it must be
 * an https Microsoft-owned endpoint. This also protects proactive sends from
 * being redirected to an arbitrary host if a stored value is ever tampered
 * with.
 */
export function normalizeTeamsServiceUrl(value?: string | null): string {
  const raw = (value || "").trim() || DEFAULT_SERVICE_URL;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid Teams service URL.");
  }

  if (url.protocol !== "https:") {
    throw new Error("Teams service URL must use https.");
  }

  const host = url.hostname.toLowerCase();
  const isLocalDev =
    process.env.NODE_ENV !== "production" &&
    (host === "localhost" || host === "127.0.0.1");
  const allowed =
    isLocalDev ||
    host === "smba.trafficmanager.net" ||
    host.endsWith(".botframework.com") ||
    host.endsWith(".trafficmanager.net") ||
    host.endsWith(".teams.microsoft.com");

  if (!allowed) {
    throw new Error(`Untrusted Teams service URL host: ${host}`);
  }

  return url.toString().replace(/\/+$/, "");
}

/**
 * Resolve the configured office conversation for a notification kind. This
 * ignores TEAMS_ENABLED so the webhook can still verify which conversation an
 * approval tap came from while the integration is being set up.
 */
export function getTeamsChannelConfig(
  kind: TeamsChannelKind,
): TeamsChannelConfig | null {
  const env = CHANNEL_ENV[kind];
  const conversationId = (process.env[env.conversationId] || "").trim();
  if (!conversationId) return null;

  try {
    return {
      conversationId,
      serviceUrl: normalizeTeamsServiceUrl(
        process.env[env.serviceUrl] || process.env.TEAMS_SERVICE_URL,
      ),
    };
  } catch (error) {
    console.warn(`[teams.client] Invalid service URL for ${kind}:`, error);
    return null;
  }
}

/** Resolve a channel target, returning null when Teams is disabled/unconfigured. */
export function resolveTeamsChannel(
  kind: TeamsChannelKind,
): TeamsChannelConfig | null {
  if (!isTeamsEnabled()) return null;
  return getTeamsChannelConfig(kind);
}

type CachedToken = {
  key: string;
  token: string;
  expiresAt: number;
};

let cachedToken: CachedToken | null = null;

function getCredentials(): {
  appId: string;
  appPassword: string;
  tenantId: string;
} {
  const appId = (process.env.MICROSOFT_APP_ID || "").trim();
  const appPassword = (process.env.MICROSOFT_APP_PASSWORD || "").trim();
  const tenantId = (process.env.MICROSOFT_APP_TENANT_ID || "").trim() || "botframework.com";

  if (!appId || !appPassword) {
    throw new Error(
      "Microsoft Teams credentials are missing. Set MICROSOFT_APP_ID and MICROSOFT_APP_PASSWORD.",
    );
  }

  return { appId, appPassword, tenantId };
}

/**
 * Get (and cache) an app-only access token for the Bot Framework Connector.
 * The token is refreshed one minute before expiry.
 */
export async function getTeamsBotToken(): Promise<string> {
  const { appId, appPassword, tenantId } = getCredentials();
  const cacheKey = `${tenantId}:${appId}`;
  const now = Date.now();

  if (
    cachedToken &&
    cachedToken.key === cacheKey &&
    cachedToken.expiresAt > now + 60_000
  ) {
    return cachedToken.token;
  }

  const response = await fetch(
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
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Microsoft identity token request failed: ${response.status}${detail ? ` (${detail.slice(0, 300)})` : ""}`,
    );
  }

  const body = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };

  if (!body.access_token) {
    throw new Error("Microsoft identity token response did not include access_token.");
  }

  const expiresIn = Number(body.expires_in) || 3600;
  cachedToken = {
    key: cacheKey,
    token: body.access_token,
    expiresAt: now + expiresIn * 1000,
  };

  return body.access_token;
}

function conversationActivitiesUrl(
  serviceUrl: string,
  conversationId: string,
): string {
  return `${normalizeTeamsServiceUrl(serviceUrl)}/v3/conversations/${encodeURIComponent(
    conversationId,
  )}/activities`;
}

function messageActivity(
  card: TeamsAdaptiveCard,
  summary?: string,
  fileAttachments?: TeamsFileAttachment[],
) {
  const attachments: Array<{ contentType: string; contentUrl?: string | null; content?: unknown; name?: string }> = [
    {
      contentType: CARD_CONTENT_TYPE,
      contentUrl: null,
      content: card,
    },
  ];

  for (const attachment of fileAttachments ?? []) {
    attachments.push({
      contentType: attachment.contentType,
      contentUrl: attachment.contentUrl,
      name: attachment.name,
    });
  }

  return {
    type: "message",
    channelId: "msteams",
    ...(summary ? { summary } : {}),
    attachments,
  };
}

async function readErrorDetail(response: Response): Promise<string> {
  const detail = await response.text().catch(() => "");
  return detail.slice(0, 500);
}

export type TeamsFileAttachment = {
  contentType: string;
  contentUrl: string;
  name: string;
};

/**
 * Send an Adaptive Card to a conversation. Throws on failure so callers can
 * decide whether the notification is best-effort (attendance) or important.
 * Optional fileAttachments are appended as additional attachments so the file
 * is available in the Teams channel (e.g. a sick-leave medical certificate).
 */
export async function sendTeamsActivity(params: {
  serviceUrl: string;
  conversationId: string;
  card: TeamsAdaptiveCard;
  summary?: string;
  fileAttachments?: TeamsFileAttachment[];
}): Promise<{ id?: string }> {
  const token = await getTeamsBotToken();
  const response = await fetch(
    conversationActivitiesUrl(params.serviceUrl, params.conversationId),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(messageActivity(params.card, params.summary, params.fileAttachments)),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(
      `Teams send failed: ${response.status}${detail ? ` (${detail})` : ""}`,
    );
  }

  return (await response.json().catch(() => ({}))) as { id?: string };
}

/** Update an existing bot message (used to replace Approve/Reject with a decision). */
export async function updateTeamsActivity(params: {
  serviceUrl: string;
  conversationId: string;
  activityId: string;
  card: TeamsAdaptiveCard;
  summary?: string;
}): Promise<void> {
  const token = await getTeamsBotToken();
  const response = await fetch(
    `${conversationActivitiesUrl(
      params.serviceUrl,
      params.conversationId,
    )}/${encodeURIComponent(params.activityId)}`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(messageActivity(params.card, params.summary)),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(
      `Teams update failed: ${response.status}${detail ? ` (${detail})` : ""}`,
    );
  }
}

/**
 * Proactive 1:1 message. Returns true on delivery, false otherwise. Never
 * throws, so one unreachable employee cannot abort a reminder run.
 */
export async function sendTeamsDirectMessage(params: {
  serviceUrl: string;
  conversationId: string;
  card: TeamsAdaptiveCard;
  summary?: string;
}): Promise<boolean> {
  try {
    await sendTeamsActivity(params);
    return true;
  } catch (error) {
    console.warn("[teams.client] Direct message failed:", error);
    return false;
  }
}
