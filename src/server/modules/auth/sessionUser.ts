// src/server/modules/auth/sessionUser.ts
// Server-side helper to resolve the authenticated user from the session cookie.
// The session cookie is written by the login API (see src/app/lib/session.ts).

import { cookies } from "next/headers";
import { RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";

export type AuthenticatedUser = {
  id: string;
  name: string;
  role: RoleName | null;
};

/**
 * Read the authenticated user from the session cookie and verify the account
 * still exists in the database. Returns null when unauthenticated.
 */
export async function getAuthenticatedUser(): Promise<AuthenticatedUser | null> {
  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_KEY);
    if (!sessionCookie) return null;

    const stored = JSON.parse(decodeURIComponent(sessionCookie.value));
    const user = stored?.user;
    if (!user || !user.id) return null;

    const dbUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        name: true,
        userRoles: { select: { role: { select: { name: true } } } },
      },
    });

    if (!dbUser) return null;

    return {
      id: dbUser.id,
      name: dbUser.name,
      role: dbUser.userRoles[0]?.role.name ?? null,
    };
  } catch {
    return null;
  }
}