// src/features/attendance/utils/scan-url.ts
// Helpers for building the URL encoded inside the attendance QR codes.
//
// The QR code is scanned by employees on their phones, so the encoded URL must
// point at a host the phone can reach. Using `window.location.origin` of the
// display station is wrong when that origin is `localhost` or an internal
// host/IP — phones then fail to open the link. Instead we prefer the public,
// reachable origin configured via `NEXT_PUBLIC_APP_URL` and only fall back to
// the current origin when no public URL is configured.

/**
 * Resolve the origin (scheme + host) that should be embedded in QR codes.
 *
 * Priority:
 *  1. `NEXT_PUBLIC_APP_URL` (e.g. https://attendance.example.com) — the
 *     publicly reachable address of the deployment.
 *  2. The provided fallback origin (typically `window.location.origin`).
 *  3. `window.location.origin` when running in the browser.
 */
export function getPublicAppOrigin(fallbackOrigin?: string): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      // Normalise to a bare origin so a trailing path/slash is harmless.
      return new URL(configured).origin;
    } catch {
      // Ignore an invalid configuration and fall through to the fallbacks.
    }
  }

  if (fallbackOrigin) return fallbackOrigin;

  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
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