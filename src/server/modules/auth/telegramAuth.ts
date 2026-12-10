// src/server/modules/auth/telegramAuth.ts
import "server-only";
import crypto from "crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

/**
 * Telegram Login Widget payload.
 *
 * When a user taps the "Login with Telegram" button and authorises, Telegram
 * redirects the browser to the configured `data-auth-url` (our callback route)
 * with these fields appended as query parameters. `hash` is an HMAC-SHA256 of
 * the other fields, keyed by SHA256(bot token), which lets us verify the data
 * really came from Telegram and was not tampered with.
 *
 * Docs: https://core.telegram.org/widgets/login#checking-authorization
 */
export type TelegramAuthPayload = {
  /** Numeric Telegram user id. */
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  /** Unix timestamp (seconds) of when the user authorised. */
  auth_date: number;
  /** Hex HMAC-SHA256 signature. */
  hash: string;
};

export type TelegramVerificationResult =
  | { ok: true; data: TelegramAuthPayload }
  | { ok: false; error: string };

/** Constant-time comparison of two hex strings. */
function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verify the authenticity and freshness of a Telegram Login payload.
 *
 * @param params  Raw query parameters received on the callback route.
 * @param botToken The Telegram login bot token (TELEGRAM_LOGIN_BOT_TOKEN).
 * @param maxAgeSeconds How recent `auth_date` must be (default 24h).
 */
export function verifyTelegramLogin(
  params: Record<string, string>,
  botToken: string,
  maxAgeSeconds = 24 * 60 * 60,
): TelegramVerificationResult {
  const hash = params.hash;
  if (!hash) return { ok: false, error: "Missing hash." };

  const idRaw = params.id;
  const authDateRaw = params.auth_date;
  if (!idRaw || !authDateRaw) {
    return { ok: false, error: "Missing id or auth_date." };
  }

  const id = Number(idRaw);
  const authDate = Number(authDateRaw);
  if (!Number.isFinite(id) || !Number.isFinite(authDate)) {
    return { ok: false, error: "Invalid id or auth_date." };
  }

  // Reject stale payloads (replay protection).
  if (Date.now() / 1000 - authDate > maxAgeSeconds) {
    return { ok: false, error: "Login payload expired. Please try again." };
  }

  // Build the data-check-string: all Telegram-signed fields except `hash`,
  // sorted by key, joined as `key=value` with newlines. Our own callback
  // params (`role` from the login page, `id_token` from the new widget) are
  // NOT part of Telegram's signed payload and must be excluded — including
  // them would make every legacy-hash verification fail with "Invalid
  // signature." whenever a registration role was chosen.
  const checkString = Object.keys(params)
    .filter((key) => key !== "hash" && key !== "role" && key !== "id_token")
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("\n");

  const secretKey = crypto.createHash("sha256").update(botToken).digest();
  const computed = crypto
    .createHmac("sha256", secretKey)
    .update(checkString)
    .digest("hex");

  if (!safeEqualHex(computed, hash)) {
    return { ok: false, error: "Invalid signature." };
  }

  return {
    ok: true,
    data: {
      id,
      first_name: params.first_name,
      last_name: params.last_name,
      username: params.username,
      photo_url: params.photo_url,
      auth_date: authDate,
      hash,
    },
  };
}

/**
 * Telegram's OIDC signing keys (JWKS), resolved from the discovery document and
 * cached after the first call. Used to verify the `id_token` returned by the
 * current Telegram Login widget (`https://oauth.telegram.org/js/telegram-login.js`).
 */
let telegramJwksPromise: Promise<ReturnType<typeof createRemoteJWKSet>> | null =
  null;

async function getTelegramJwks() {
  if (!telegramJwksPromise) {
    telegramJwksPromise = (async () => {
      const res = await fetch(
        "https://oauth.telegram.org/.well-known/openid-configuration",
      );
      if (!res.ok) {
        throw new Error("Could not load Telegram OIDC configuration.");
      }
      const config = (await res.json()) as { jwks_uri?: string };
      const jwksUri =
        config.jwks_uri || "https://oauth.telegram.org/.well-known/jwks.json";
      return createRemoteJWKSet(new URL(jwksUri));
    })().catch((error) => {
      // Allow a retry on the next attempt if discovery failed.
      telegramJwksPromise = null;
      throw error;
    });
  }
  return telegramJwksPromise;
}

/** Normalised claims we use from a verified Telegram `id_token`. */
export type TelegramIdTokenUser = {
  /** Stable Telegram user id. */
  id: string;
  fullName: string;
  username?: string;
  photoUrl?: string;
};

/**
 * Verify a Telegram `id_token` (RS256 JWT) and return the normalised user.
 *
 * The token is validated against Telegram's published JWKS, and its `iss`, `aud`
 * and `exp` claims are checked. Throws if the token is invalid/expired.
 *
 * @param idToken           The raw `id_token` JWT from the widget.
 * @param expectedAudience  The bot id (client id) the token was issued for.
 */
export async function verifyTelegramIdToken(
  idToken: string,
  expectedAudience: string,
): Promise<TelegramIdTokenUser> {
  const { payload } = await jwtVerify(idToken, await getTelegramJwks(), {
    issuer: "https://oauth.telegram.org",
    audience: expectedAudience,
  });

  // The numeric Telegram user id is carried in `id`; older tokens may only have
  // `sub`. Prefer `id` to stay consistent with the id stored by the legacy flow.
  const id = String(payload.id ?? payload.sub ?? "");
  if (!id) {
    throw new Error("Telegram id_token is missing a user id.");
  }

  const fullName =
    (payload.name as string | undefined) ||
    [payload.given_name, payload.family_name].filter(Boolean).join(" ").trim() ||
    "Telegram User";

  return {
    id,
    fullName,
    username: payload.preferred_username as string | undefined,
    photoUrl: payload.picture as string | undefined,
  };
}