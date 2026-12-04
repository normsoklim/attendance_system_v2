// src/server/modules/auth/session.ts
import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";

/**
 * Read the current user id from the session cookie written at login.
 *
 * The cookie value may be URL-encoded once or twice (server-set cookies are
 * re-encoded), so several candidate representations are tried.
 */
export async function getSessionUserId(): Promise<string | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_KEY)?.value;
  if (!raw) return null;

  const candidates = [raw];
  try {
    candidates.push(decodeURIComponent(raw));
    candidates.push(decodeURIComponent(decodeURIComponent(raw)));
  } catch {
    // ignore malformed encoding
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as { user?: { id?: string } };
      if (parsed?.user?.id) return parsed.user.id;
    } catch {
      // try next candidate
    }
  }
  return null;
}
