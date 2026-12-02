import type { SessionUser, AttendanceSnapshot } from "@/shared/types";

export const SESSION_KEY = "ann-attendance-session";
export const SESSION_COOKIE_KEY = "ann_attendance_session";
export const SNAPSHOT_CACHE_KEY = "ann-attendance-snapshot";
/** Default session lifetime used when "Remember me" is enabled (30 days). */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_TTL_SECONDS = Math.floor(SESSION_TTL_MS / 1000);
/** localStorage key that records whether the user opted into "Remember me". */
export const REMEMBER_KEY = "ann-attendance-remember";
export const SNAPSHOT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type SnapshotScope = "startup" | "full";

export type StoredSession = {
  user: SessionUser;
  lastSeen: number;
};

export type StoredSnapshot = {
  snapshot: AttendanceSnapshot;
  savedAt: number;
  scope?: SnapshotScope;
};

export function readCookie(name: string): string {
  if (typeof document === "undefined") return "";
  const prefix = `${name}=`;
  return document.cookie
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(prefix))
    ?.slice(prefix.length) || "";
}

/**
 * Persist the session.
 *
 * When `remember` is true the cookie/localStorage are written with a 30-day
 * Max-Age so the user stays signed in across browser restarts. When false the
 * cookie becomes a session cookie (cleared when the browser closes) while
 * localStorage still holds the user for the current tab session.
 */
export function writeStoredSession(user: SessionUser, remember = isRemembered()): void {
  const stored = JSON.stringify({ user, lastSeen: Date.now() });
  if (typeof window !== "undefined") {
    window.localStorage.setItem(SESSION_KEY, stored);
    window.localStorage.setItem(REMEMBER_KEY, remember ? "1" : "0");
    const maxAge = remember ? `; Max-Age=${SESSION_TTL_SECONDS}` : "";
    // Only send the cookie over HTTPS in production.
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    document.cookie = `${SESSION_COOKIE_KEY}=${encodeURIComponent(stored)}${maxAge}; Path=/; SameSite=Lax${secure}`;
  }
}

/** Returns whether the user previously opted into a persistent ("Remember me") session. */
export function isRemembered(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(REMEMBER_KEY) === "1";
}

export function clearStoredSession(): void {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(SESSION_KEY);
    window.localStorage.removeItem(SNAPSHOT_CACHE_KEY);
    window.localStorage.removeItem(REMEMBER_KEY);
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    document.cookie = `${SESSION_COOKIE_KEY}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
  }
}

/** Decode a cookie value, tolerating double-encoding from server-set cookies. */
function decodeCookieValue(value: string): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function readStoredSession(): SessionUser | null {
  if (typeof window === "undefined") return null;

  const localRaw = window.localStorage.getItem(SESSION_KEY);
  const cookieRaw = readCookie(SESSION_COOKIE_KEY) || "";

  // No stored session at all is a normal unauthenticated state (first visit,
  // logged out, or previously cleared) — not an error. Return quietly instead
  // of emitting a warning that error trackers were picking up and misreporting
  // against the MediaPipe console wrapper in `lib/face/landmarker.ts`.
  if (!localRaw && !cookieRaw) {
    return null;
  }

  // The session may be stored as raw JSON (localStorage / client-set cookie) or
  // URL-encoded once (client cookie) or twice (server-set cookie via
  // NextResponse.cookies.set, which re-encodes the value). Try each candidate so
  // a server-established session (Telegram / Google login) restores correctly.
  const candidates = Array.from(
    new Set(
      [
        localRaw,
        cookieRaw,
        decodeCookieValue(cookieRaw),
        decodeCookieValue(decodeCookieValue(cookieRaw)),
      ].filter((value): value is string => Boolean(value)),
    ),
  );

  console.log(
    "[session] readStoredSession: cookiePresent =",
    Boolean(cookieRaw),
    "| localStoragePresent =",
    Boolean(localRaw),
    "| candidates =",
    candidates.length,
  );

  for (const candidate of candidates) {
    try {
      const stored = JSON.parse(candidate) as StoredSession;
      const lastSeen = typeof stored.lastSeen === "number" ? stored.lastSeen : Date.now();
      if (stored.user && Date.now() - lastSeen <= SESSION_TTL_MS) {
        console.log("[session] restored user from stored session:", stored.user.id);
        writeStoredSession(stored.user);
        return stored.user;
      }
    } catch {
      // Try the next candidate representation.
    }
  }

  console.warn("[session] no valid session could be parsed -> clearing");
  clearStoredSession();
  return null;
}

export function readCachedSnapshot(): {
  snapshot: AttendanceSnapshot;
  scope: SnapshotScope;
} | null {
  if (typeof window === "undefined") return null;
  const rawSnapshot = window.localStorage.getItem(SNAPSHOT_CACHE_KEY);
  if (!rawSnapshot) return null;

  try {
    const stored = JSON.parse(rawSnapshot) as StoredSnapshot;
    if (stored.snapshot && Date.now() - stored.savedAt <= SNAPSHOT_CACHE_TTL_MS) {
      return { snapshot: stored.snapshot, scope: stored.scope || "startup" };
    }
  } catch {
    // Ignore malformed cache and refresh from the API.
  }

  window.localStorage.removeItem(SNAPSHOT_CACHE_KEY);
  return null;
}

export function writeCachedSnapshot(
  snapshot: AttendanceSnapshot,
  scope: SnapshotScope
): void {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(
      SNAPSHOT_CACHE_KEY,
      JSON.stringify({ snapshot, savedAt: Date.now(), scope })
    );
  }
}

export function clearCachedSnapshot(): void {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(SNAPSHOT_CACHE_KEY);
  }
}
