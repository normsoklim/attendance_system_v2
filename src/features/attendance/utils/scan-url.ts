// src/features/attendance/utils/scan-url.ts
// Helpers for building the URL encoded inside the attendance QR codes.
//
// The QR code is scanned by employees on their phones, so the encoded URL must
// point at a host the phone can reach. We prefer the live origin the display
// station is actually served from (`window.location.origin`) so the QR always
// matches the current deployment and never a stale, build-time-inlined value.
// `NEXT_PUBLIC_APP_URL` is only used as a fallback (e.g. server-side rendering
// where there is no window), because it is baked into the bundle at build time
// and cannot reflect a later change without a rebuild.

/**
 * Resolve the origin (scheme + host) that should be embedded in QR codes.
 *
 * Priority:
 *  1. The provided fallback origin (typically `window.location.origin`) — the
 *     host the display station is currently served from.
 *  2. `window.location.origin` when running in the browser.
 *  3. `NEXT_PUBLIC_APP_URL` (e.g. https://attendance.example.com) — the
 *     build-time-configured public address, used only when no live origin exists.
 */
export function getPublicAppOrigin(fallbackOrigin?: string): string {
  if (fallbackOrigin) return fallbackOrigin;

  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }

  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      // Normalise to a bare origin so a trailing path/slash is harmless.
      return new URL(configured).origin;
    } catch {
      // Ignore an invalid configuration and fall through to the fallback.
    }
  }

  return "";
}

/**
 * Build the absolute URL encoded in an attendance QR code.
 * Points at the attendance page with the token + category pre-filled so the
 * page can auto-submit the scan.
 */
export function buildAttendanceScanUrl(
  token: string,
  category?: "check-in" | "check-out",
  fallbackOrigin?: string,
): string {
  const origin = getPublicAppOrigin(fallbackOrigin);
  const url = new URL(
    "/dashboard/attendance",
    origin || "http://localhost",
  );
  url.searchParams.set("attendanceToken", token);
  if (category) {
    url.searchParams.set("category", category);
  }
  return url.toString();
}