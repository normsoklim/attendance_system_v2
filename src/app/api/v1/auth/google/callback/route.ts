// src/app/api/v1/auth/google/callback/route.ts
//
// Google Sign-In — OAuth 2.0 callback.
//
// Google redirects the browser here (GOOGLE_CALLBACK_URL) with `code` + `state`.
// We verify the `state` against the cookie set by the start route, exchange the
// code for tokens, verify the `id_token`, resolve (or create) the matching local
// user, set the session cookie, and redirect to the dashboard.

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { Prisma, RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import type { SessionUser, UserRole } from "@/shared/types";
import {
  exchangeGoogleCode,
  verifyGoogleIdToken,
} from "@/server/modules/auth/googleAuth";
import { SESSION_COOKIE_KEY, SESSION_TTL_SECONDS } from "@/app/lib/session";
import { isPrivilegedRole } from "@/shared/navigation";
import { loginBlockedMessage } from "@/server/modules/auth/employmentStatus";
import { findUserByNameOrderInsensitive } from "@/server/modules/auth/nameMatch";

export const dynamic = "force-dynamic";

const STATE_COOKIE_KEY = "ggl_oauth_state";
const ROLE_COOKIE_KEY = "ggl_oauth_role";

function toClientRole(role: RoleName): UserRole {
  if (role === RoleName.ADMIN) return "boss";
  if (role === RoleName.HR) return "hr";
  if (role === RoleName.SUPER_ADMIN) return "super_admin";
  if (role === RoleName.NOT_YET_ROLE) return "not_yet_role";
  if (role === RoleName.INTERNSHIP) return "intern";
  return "staff";
}

function getUserRoleName(
  user: { userRoles: { role: { name: RoleName } }[] } | null,
): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

/**
 * Build the session redirect response with the session cookie attached.
 *
 * The cookie MUST be set on the returned NextResponse (not via `cookies().set()`)
 * so the `Set-Cookie` header is guaranteed to be included on the redirect
 * response. Otherwise the browser never stores the session and the dashboard
 * proxy bounces the user back to /login.
 */
function buildSessionRedirect(
  destination: string,
  user: SessionUser,
  remember = false,
): NextResponse {
  const payload = encodeURIComponent(
    JSON.stringify({ user, lastSeen: Date.now() }),
  );
  const response = NextResponse.redirect(destination);
  response.cookies.set(SESSION_COOKIE_KEY, payload, {
    ...(remember ? { maxAge: SESSION_TTL_SECONDS } : {}),
    path: "/",
    sameSite: "lax",
    // Only send the session cookie over HTTPS in production.
    secure: process.env.NODE_ENV === "production",
  });
  return response;
}

/** Build the public session user from a Prisma user record. */
function buildSessionUser(user: {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  photoUrl?: string | null;
  profile: { name?: string | null; phone?: string | null; photoUrl?: string | null; employeeType?: string | null; position?: string | null } | null;
  userRoles: { role: { name: RoleName } }[];
}): SessionUser {
  const dbRole = getUserRoleName(user);
  const isIntern =
    user.profile?.employeeType === "intern" || user.profile?.position === "Internship";
  const baseRole = dbRole ? toClientRole(dbRole) : "not_yet_role";
  const clientRole: UserRole =
    isIntern && (baseRole === "staff" || baseRole === "not_yet_role") ? "intern" : baseRole;

  return {
    id: user.id,
    username: user.name,
    name: user.profile?.name || user.name,
    email: user.email ?? undefined,
    phone: user.profile?.phone || user.phone || undefined,
    role: clientRole,
    staffId: user.id,
    photoUrl: user.profile?.photoUrl || user.photoUrl || undefined,
  };
}

/**
 * Resolve the public origin to redirect to. Behind a reverse proxy / ngrok the
 * incoming `request.url` reflects the internal bind address, so prefer the
 * configured public URL and only fall back to the request origin.
 */
function getAppOrigin(request: NextRequest): string {
  // Prefer the Google callback's origin so the post-login redirect stays on the
  // same host Google was configured with (e.g. http://localhost:3000).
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

  // 1) Verify the anti-CSRF state matches the cookie set by the start route.
  const state = request.nextUrl.searchParams.get("state");
  const cookieStore = await cookies();
  const expectedState = cookieStore.get(STATE_COOKIE_KEY)?.value;
  // Read the optional self-registration role and clear both cookies (single use).
  const roleCookie = cookieStore.get(ROLE_COOKIE_KEY)?.value;
  cookieStore.delete(ROLE_COOKIE_KEY);
  const requestedRole: RoleName =
    roleCookie === "staff"
      ? RoleName.STAFF
      : roleCookie === "intern"
        ? RoleName.INTERNSHIP
        : RoleName.NOT_YET_ROLE;
  // Clear the state cookie regardless of outcome (single use).
  cookieStore.delete(STATE_COOKIE_KEY);
  if (!state || !expectedState || state !== expectedState) {
    console.warn("[auth/google] State mismatch — possible CSRF.");
    return redirectToLogin(request, "Google login failed. Please try again.");
  }

  // 2) Google may report a user-cancelled / failed consent.
  const errorParam = request.nextUrl.searchParams.get("error");
  if (errorParam) {
    return redirectToLogin(request, "Google login was cancelled.");
  }

  const code = request.nextUrl.searchParams.get("code");
  if (!code) {
    return redirectToLogin(request, "Google login failed. Please try again.");
  }

  try {
    // 3) Exchange the code for tokens and verify the id_token.
    const tokens = await exchangeGoogleCode(code, clientId, clientSecret, callbackUrl);
    const googleUser = await verifyGoogleIdToken(tokens.idToken, clientId);

    // 4) Resolve the local user.
    let user = await prisma.user.findUnique({
      where: { googleId: googleUser.id },
      include: { profile: true, userRoles: { include: { role: true } } },
    });

    // 4a) Not linked by googleId yet — maybe an existing account with the same
    //     verified email. Link it so returning users keep their data/role.
    if (!user && googleUser.email) {
      const byEmail = await prisma.user.findUnique({
        where: { email: googleUser.email },
        include: { profile: true, userRoles: { include: { role: true } } },
      });
      if (byEmail) {
        user = await prisma.user.update({
          where: { id: byEmail.id },
          data: { googleId: googleUser.id, emailVerified: true },
          include: { profile: true, userRoles: { include: { role: true } } },
        });
      }
    }

    // 4a-2) Still nothing — maybe the same person signed up earlier with a
    //        different provider (e.g. Telegram) and reported their name in a
    //        different order ("Lim Saifudine" vs "Saifudine Lim"). Link the
    //        existing account by an order-insensitive name match instead of
    //        creating a duplicate. The Google email is only copied over when the
    //        existing account has none, to avoid clobbering a different address.
    if (!user) {
      const byName = await findUserByNameOrderInsensitive(googleUser.fullName);
      if (byName) {
        user = await prisma.user.update({
          where: { id: byName.id },
          data: {
            googleId: googleUser.id,
            emailVerified: true,
          },
          include: { profile: true, userRoles: { include: { role: true } } },
        });
      }
    }

    // 4b) Still nothing — create a fresh account. Google has verified ownership
    //     of the email, so we mark emailVerified true to avoid blocking login.
    if (!user) {
      const created = await prisma.user.create({
        data: {
          name: googleUser.fullName,
          email: googleUser.email,
          googleId: googleUser.id,
          emailVerified: true,
          // Password is required by the schema but unused for Google logins.
          password: await import("bcryptjs").then((m) =>
            m.default.hash(crypto.randomUUID(), 10),
          ),
        } as Prisma.UserUncheckedCreateInput,
        include: { profile: true, userRoles: { include: { role: true } } },
      });

      // Assign the role chosen on the login page (defaults to "not yet role").
      const role = await prisma.role.upsert({
        where: { name: requestedRole },
        update: {},
        create: {
          id: crypto.randomUUID(),
          name: requestedRole,
          description: `Auto-created ${requestedRole} role`,
        } as Prisma.RoleUncheckedCreateInput,
      });
      await prisma.userRole.create({
        data: { userId: created.id, roleId: role.id },
      });

      user = await prisma.user.findUnique({
        where: { id: created.id },
        include: { profile: true, userRoles: { include: { role: true } } },
      });
    }

    if (!user) {
      return redirectToLogin(request, "Could not complete Google login.");
    }

    // 4c) Block users whose employment has ended (e.g. resigned) from logging in.
    const blockedMessage = loginBlockedMessage(user.status);
    if (blockedMessage) {
      return redirectToLogin(request, blockedMessage);
    }

    // 5) Establish the session and redirect to the role's landing page.
    const sessionUser = buildSessionUser(user);

    const target = isPrivilegedRole(sessionUser.role)
      ? "/dashboard"
      : "/dashboard/attendance";
    return buildSessionRedirect(
      new URL(target, getAppOrigin(request)).toString(),
      sessionUser,
      true,
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown error";
    console.error("[auth/google] Login error:", reason);
    return redirectToLogin(request, "Could not complete Google login.");
  }
}