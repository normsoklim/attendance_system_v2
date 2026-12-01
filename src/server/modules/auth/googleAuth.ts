// src/server/modules/auth/googleAuth.ts
import "server-only";
import { createRemoteJWKSet, jwtVerify } from "jose";

/**
 * Google Sign-In (OAuth 2.0 Authorization Code flow).
 *
 * Flow:
 *   1. The browser hits GET /api/v1/auth/google, which redirects to Google's
 *      consent screen (see buildGoogleAuthUrl).
 *   2. Google redirects back to GOOGLE_CALLBACK_URL with `code` + `state`.
 *   3. The callback route exchanges the code for tokens (exchangeGoogleCode),
 *      verifies the returned `id_token` (verifyGoogleIdToken), and signs in.
 *
 * Docs: https://developers.google.com/identity/openid-connect/openid-connect
 */

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

/** Google's OIDC signing keys (JWKS), cached after the first call. */
let googleJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getGoogleJwks() {
  if (!googleJwks) {
    googleJwks = createRemoteJWKSet(
      new URL("https://www.googleapis.com/oauth2/v3/certs"),
    );
  }
  return googleJwks;
}

/** Normalised claims we use from a verified Google `id_token`. */
export type GoogleUser = {
  /** Stable Google account id (`sub`). */
  id: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  photoUrl?: string;
};

/**
 * Build the Google consent-screen URL the browser is redirected to.
 *
 * @param clientId    OAuth client id (GOOGLE_CLIENT_ID).
 * @param redirectUri Callback URL (GOOGLE_CALLBACK_URL).
 * @param state       Opaque anti-CSRF value round-tripped through Google.
 */
export function buildGoogleAuthUrl(
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

export type GoogleTokenSet = {
  idToken: string;
  accessToken?: string;
};

/**
 * Exchange an authorization `code` for tokens at Google's token endpoint.
 * Throws if Google returns an error response.
 */
export async function exchangeGoogleCode(
  code: string,
  clientId: string,
  clientSecret: string,
  redirectUri: string,
): Promise<GoogleTokenSet> {
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Google token exchange failed (${res.status}): ${detail}`);
  }

  const json = (await res.json()) as {
    id_token?: string;
    access_token?: string;
  };
  if (!json.id_token) {
    throw new Error("Google token response did not include an id_token.");
  }
  return { idToken: json.id_token, accessToken: json.access_token };
}

/**
 * Verify a Google `id_token` (RS256 JWT) and return the normalised user.
 *
 * The token is validated against Google's published JWKS, and its `iss`, `aud`
 * and `exp` claims are checked. Throws if the token is invalid/expired.
 *
 * @param idToken          The raw `id_token` JWT from the token exchange.
 * @param expectedAudience The OAuth client id the token was issued for.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  expectedAudience: string,
): Promise<GoogleUser> {
  const { payload } = await jwtVerify(idToken, await getGoogleJwks(), {
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: expectedAudience,
  });

  const id = String(payload.sub ?? "");
  const email = String(payload.email ?? "");
  if (!id || !email) {
    throw new Error("Google id_token is missing a sub or email.");
  }

  const fullName =
    (payload.name as string | undefined) ||
    [payload.given_name, payload.family_name].filter(Boolean).join(" ").trim() ||
    email;

  return {
    id,
    email,
    emailVerified: payload.email_verified === true,
    fullName,
    photoUrl: payload.picture as string | undefined,
  };
}