// src/app/api/v1/auth/telegram/callback/route.ts
//
// Telegram Login Widget callback.
//
// After the user authorises on Telegram, the widget redirects the browser here
// (the configured TELEGRAM_REDIRECT_URI) with the auth fields + a `hash` query
// parameter. We verify the hash, resolve (or create) the matching local user,
// set the session cookie, and redirect to the dashboard.

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { Prisma, RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import type { SessionUser, UserRole } from "@/shared/types";
import {
  verifyTelegramLogin,
  verifyTelegramIdToken,
} from "@/server/modules/auth/telegramAuth";
import { SESSION_COOKIE_KEY, SESSION_TTL_SECONDS } from "@/app/lib/session";
import { isPrivilegedRole } from "@/shared/navigation";
import { loginBlockedMessage } from "@/server/modules/auth/employmentStatus";
import { findUserByNameOrderInsensitive } from "@/server/modules/auth/nameMatch";

export const dynamic = "force-dynamic";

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
  // The browser reaches this callback via a same-site top-level navigation
  // (window.location.href from the login page), so SameSite=Lax is enough for
  // the cookie to be stored and sent back on the redirect to the dashboard.
  // `Secure` is only set in production: forcing it unconditionally made the
  // browser drop the cookie entirely on plain-HTTP origins (localhost dev,
  // LAN IP), so the dashboard bounced straight back to /login. This mirrors
  // the Google callback.
  response.cookies.set(SESSION_COOKIE_KEY, payload, {
    ...(remember ? { maxAge: SESSION_TTL_SECONDS } : {}),
    path: "/",
    sameSite: "lax",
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
 * Resolve the public origin to redirect to.
 *
 * Prefer the origin the browser actually used to reach this callback
 * (`request.nextUrl.origin`) so the session cookie is set for — and the
 * redirect lands on — the same host the user is on (localhost dev, ngrok
 * tunnel, Vercel preview, production). Previously the configured
 * NEXT_PUBLIC_APP_URL always won, so e.g. testing on localhost with the
 * production URL in `.env` redirected to the production domain and the
 * session appeared to vanish. Only when the request origin is the internal
 * bind address (0.0.0.0, seen behind some proxies) do we fall back to the
 * configured public URLs.
 */
function getAppOrigin(request: NextRequest): string {
  const requestOrigin = request.nextUrl.origin;
  try {
    if (new URL(requestOrigin).hostname !== "0.0.0.0") {
      return requestOrigin;
    }
  } catch {
    // Fall through to the configured URLs.
  }
  const configured =
    process.env.TELEGRAM_REDIRECT_URI ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXTAUTH_URL;
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Ignore malformed config and fall through to the request origin.
    }
  }
  return requestOrigin;
}

/**
 * Stable error codes understood by the login page (`telegramError` param).
 * The login page maps codes to localised messages and never reflects raw
 * URL values — sending human sentences here (as before) made every failure
 * invisible to the user ("nothing happened").
 */
type TelegramErrorCode =
  | "not_configured"
  | "verification_failed"
  | "login_failed"
  | "account_blocked";

function redirectToLogin(request: NextRequest, code: TelegramErrorCode): NextResponse {
  const url = new URL("/login", getAppOrigin(request));
  url.searchParams.set("telegramError", code);
  console.warn("[telegram][callback] redirecting to login:", code);
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  const botToken = process.env.TELEGRAM_LOGIN_BOT_TOKEN;
  if (!botToken) {
    console.error("[auth/telegram] TELEGRAM_LOGIN_BOT_TOKEN is not configured.");
    return redirectToLogin(request, "not_configured");
  }

  console.log(
    "[telegram][callback] GET hit. url =",
    request.nextUrl.toString(),
  );

  // Collect all query parameters as strings.
  const params: Record<string, string> = {};
  request.nextUrl.searchParams.forEach((value, key) => {
    params[key] = value;
  });
  console.log(
    "[telegram][callback] received param keys:",
    Object.keys(params),
    "| has id_token:",
    Boolean(params.id_token),
    "| has hash:",
    Boolean(params.hash),
  );

  // Two supported flows:
  //  - New widget: sends a signed `id_token` (OIDC JWT).
  //  - Legacy widget: sends `id` + `hash` + `auth_date`.
  // We prefer the `id_token` path but fall back to the `hash` path if the token
  // cannot be verified (e.g. the JWKS endpoint is unreachable from this host).
  let telegramId: string | null = null;
  let fullName = "";
  let telegramUsername = "";

  if (params.id_token) {
    const clientId =
      process.env.TELEGRAM_CLIENT_ID ||
      process.env.NEXT_PUBLIC_TELEGRAM_CLIENT_ID;
    if (!clientId) {
      console.error("[auth/telegram] TELEGRAM_CLIENT_ID is not configured.");
      return redirectToLogin(request, "not_configured");
    }
    try {
      const tgUser = await verifyTelegramIdToken(params.id_token, clientId);
      telegramId = tgUser.id;
      fullName = tgUser.fullName;
      telegramUsername = tgUser.username || "";
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Invalid Telegram token.";
      console.warn(
        "[auth/telegram] id_token verification failed, trying hash fallback:",
        reason,
      );
    }
  }

  // Fall back to legacy hash verification when the id_token path did not yield
  // a user (no id_token, or id_token verification failed above).
  if (!telegramId) {
    const verification = verifyTelegramLogin(params, botToken);
    if (!verification.ok) {
      const reason = (verification as { ok: false; error: string }).error;
      console.warn("[auth/telegram] Verification failed:", reason);
      return redirectToLogin(request, "verification_failed");
    }
    const tg = verification.data;
    telegramId = String(tg.id);
    fullName =
      [tg.first_name, tg.last_name].filter(Boolean).join(" ").trim() ||
      "Telegram User";
    telegramUsername = tg.username || "";
  }

  // Both paths above guarantee a telegramId; this guard also narrows the type.
  if (!telegramId) {
    return redirectToLogin(request, "login_failed");
  }

  try {
    // 1) Existing linked account?
    let user = await prisma.user.findUnique({
      where: { telegramId },
      include: { profile: true, userRoles: { include: { role: true } } },
    });

    // 2) Not linked by telegramId yet — maybe an existing account matches the
    //    Telegram username (or full name). Link it by updating its telegramId
    //    instead of creating a duplicate account.
    if (!user && (telegramUsername || fullName)) {
      const orConditions: Prisma.UserWhereInput[] = [];
      if (telegramUsername) {
        orConditions.push({
          name: { equals: telegramUsername, mode: "insensitive" },
        });
      }
      if (fullName) {
        orConditions.push({
          name: { equals: fullName, mode: "insensitive" },
        });
      }
      let match = orConditions.length
        ? await prisma.user.findFirst({
            where: { OR: orConditions },
            include: { profile: true, userRoles: { include: { role: true } } },
          })
        : null;

      // 2a) No exact hit — try an order-insensitive name match so that e.g.
      //     "Lim Saifudine" (Telegram) links to "Saifudine Lim" (Google).
      if (!match && fullName) {
        const byName = await findUserByNameOrderInsensitive(fullName);
        if (byName) {
          match = await prisma.user.findUnique({
            where: { id: byName.id },
            include: { profile: true, userRoles: { include: { role: true } } },
          });
        }
      }

      if (match) {
        console.log(
          "[telegram][callback] linking existing user by username/name:",
          match.id,
        );
        user = await prisma.user.update({
          where: { id: match.id },
          data: { telegramId },
          include: { profile: true, userRoles: { include: { role: true } } },
        });
      }
    }

    // 3) Still nothing — create a fresh account. Telegram has already verified
    //    ownership of the account, so the email is not verified but the login is
    //    trusted; we mark emailVerified true to avoid blocking the session.
    if (!user) {
      const created = await prisma.user.create({
        data: {
          name: fullName,
          telegramId,
          emailVerified: true,
          // Password is required by the schema but unused for Telegram logins.
          password: await import("bcryptjs").then((m) => m.default.hash(crypto.randomUUID(), 10)),
        } as Prisma.UserUncheckedCreateInput,
        include: { profile: true, userRoles: { include: { role: true } } },
      });

      // Assign the role chosen on the login page (defaults to "not yet role").
      const requestedRole: RoleName =
        params.role === "staff"
          ? RoleName.STAFF
          : params.role === "intern"
            ? RoleName.INTERNSHIP
            : RoleName.NOT_YET_ROLE;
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
      return redirectToLogin(request, "login_failed");
    }

    // Block users whose employment has ended (e.g. resigned) from logging in.
    const blockedMessage = loginBlockedMessage(user.status);
    if (blockedMessage) {
      console.warn("[telegram][callback] login blocked:", blockedMessage);
      return redirectToLogin(request, "account_blocked");
    }

    const sessionUser = buildSessionUser(user);
    console.log(
      "[telegram][callback] resolved user:",
      user.id,
      "role:",
      sessionUser.role,
    );

    // Send the user to their role's landing page: privileged roles (boss / hr /
    // super_admin) land on the dashboard, everyone else on attendance.
    const target = isPrivilegedRole(sessionUser.role)
      ? "/dashboard"
      : "/dashboard/attendance";
    console.log("[telegram][callback] success -> redirecting to", target);
    return buildSessionRedirect(
      new URL(target, getAppOrigin(request)).toString(),
      sessionUser,
      true,
    );
  } catch (error) {
    console.error("[auth/telegram] Login error:", error);
    return redirectToLogin(request, "login_failed");
  }
}