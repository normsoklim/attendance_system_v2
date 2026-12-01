// src/app/api/v1/auth/google/route.ts
//
// Google Sign-In — start of the OAuth 2.0 Authorization Code flow.
//
// The "Sign in with Google" button links here. We generate an opaque `state`
// value, stash it in a short-lived HttpOnly cookie (for CSRF protection), and
// redirect the browser to Google's consent screen. Google then sends the user
// back to GOOGLE_CALLBACK_URL with the same `state` plus an authorization `code`.

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { buildGoogleAuthUrl } from "@/server/modules/auth/googleAuth";

export const dynamic = "force-dynamic";

const STATE_COOKIE_KEY = "ggl_oauth_state";
const ROLE_COOKIE_KEY = "ggl_oauth_role";
const STATE_TTL_SECONDS = 10 * 60; // 10 minutes

/** Resolve the public origin to build absolute redirects behind a proxy/tunnel. */
function getAppOrigin(request: NextRequest): string {
  // Prefer the Google callback's origin so redirects stay on the same host
  // Google was configured with (e.g. http://localhost:3000).
  const configured =
    process.env.GOOGLE_CALLBACK_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXTAUTH_URL;
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Ignore malformed config and fall through to the request origin.
    }
  }
  return request.nextUrl.origin;
}

function redirectToLogin(request: NextRequest, message: string): NextResponse {
  const url = new URL("/login", getAppOrigin(request));
  url.searchParams.set("googleError", message);
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const callbackUrl = process.env.GOOGLE_CALLBACK_URL;

  if (!clientId || !clientSecret || !callbackUrl) {
    console.error(
      "[auth/google] GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_CALLBACK_URL must be configured.",
    );
    return redirectToLogin(request, "Google login is not configured.");
  }

  // Opaque anti-CSRF state, round-tripped through Google and verified on return.
  const state = crypto.randomUUID();

  // Optional self-registration role chosen on the login page ("staff" | "intern").
  // Persist it in a short-lived cookie so the callback can apply it to a new user.
  const roleParam = request.nextUrl.searchParams.get("role");
  const role = roleParam === "staff" || roleParam === "intern" ? roleParam : "";

  const url = new URL(buildGoogleAuthUrl(clientId, callbackUrl, state));
  const response = NextResponse.redirect(url);
  response.cookies.set(STATE_COOKIE_KEY, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: url.protocol === "https:",
    path: "/",
    maxAge: STATE_TTL_SECONDS,
  });
  response.cookies.set(ROLE_COOKIE_KEY, role, {
    httpOnly: true,
    sameSite: "lax",
    secure: url.protocol === "https:",
    path: "/",
    maxAge: STATE_TTL_SECONDS,
  });
  return response;
}