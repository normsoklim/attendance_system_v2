// src/server/security/device-info.ts
//
// Device fingerprinting for security alerts. Parses a raw HTTP `User-Agent`
// header into a small, human-readable descriptor (device kind, operating
// system, browser) so security alerts can show WHICH device triggered an
// event — e.g. "iPhone · iOS 17 · Safari" or "Windows 11 · Chrome".
//
// This is intentionally dependency-free and best-effort: User-Agent strings
// are not standardised and can be spoofed, so the result is treated as a hint
// for the security alert bot, never as a trust signal on its own.
import "server-only";

export type DeviceInfo = {
  /** Coarse device class, e.g. "Mobile", "Tablet", "Desktop", "Bot". */
  deviceType: "Mobile" | "Tablet" | "Desktop" | "Bot" | "Unknown";
  /** Operating system with a major version when available, e.g. "iOS 17". */
  os: string;
  /** Browser with a major version when available, e.g. "Chrome 120". */
  browser: string;
  /** Raw User-Agent string (truncated) for the alert record. */
  userAgent: string;
};

const MAX_UA_LENGTH = 240;

function firstMatch(ua: string, patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    const match = ua.match(pattern);
    if (match) return match[1];
  }
  return null;
}

function detectOs(ua: string): string {
  // Order matters: more specific UAs first.
  const table: [RegExp, string][] = [
    [/Windows NT 10\.0/, "Windows 10/11"],
    [/Windows NT 6\.3/, "Windows 8.1"],
    [/Windows NT 6\.2/, "Windows 8"],
    [/Windows NT 6\.1/, "Windows 7"],
    [/Windows Phone(?: OS)? ([\d.]+)/, "Windows Phone"],
    [/iPhone|iPad|iPod/, "iOS"],
    [/Mac OS X ([\d_]+)/, "macOS"],
    [/Android ([\d.]+)/, "Android"],
    [/CrOS \S+ ([\d.]+)/, "ChromeOS"],
    [/Linux/, "Linux"],
  ];
  for (const [pattern, name] of table) {
    if (pattern.test(ua)) {
      if (name === "iOS" || name === "macOS") {
        const v = firstMatch(ua, [/OS ([\d_]+)/]);
        if (v) return `${name} ${v.replace(/_/g, ".").split(".")[0]}`;
      }
      if (name === "Android") {
        const v = firstMatch(ua, [/Android ([\d.]+)/]);
        if (v) return `Android ${v}`;
      }
      return name;
    }
  }
  return "Unknown OS";
}

function detectBrowser(ua: string): string {
  // Edge (Chromium) must be checked before Chrome; Opera before Chrome too.
  const table: [RegExp, string][] = [
    [/Edg(?:e|A|iOS)?\/([\d.]+)/, "Edge"],
    [/OPR\/([\d.]+)/, "Opera"],
    [/Opera[ \/]([\d.]+)/, "Opera"],
    [/SamsungBrowser\/([\d.]+)/, "Samsung Internet"],
    [/Firefox\/([\d.]+)/, "Firefox"],
    [/FxiOS\/([\d.]+)/, "Firefox"],
    [/Version\/([\d.]+).*Safari/, "Safari"],
    [/Chrome\/([\d.]+)/, "Chrome"],
    [/CriOS\/([\d.]+)/, "Chrome"],
  ];
  for (const [pattern, name] of table) {
    const v = firstMatch(ua, [pattern]);
    if (v) return `${name} ${v.split(".")[0]}`;
  }
  return "Unknown browser";
}

function detectDeviceType(ua: string): DeviceInfo["deviceType"] {
  if (/bot\b|crawler|spider|curl|wget|python-requests|headless/i.test(ua)) return "Bot";
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) return "Tablet";
  if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua)) return "Mobile";
  if (/Android(?!.*Mobile)/i.test(ua)) return "Tablet";
  if (ua.trim().length === 0) return "Unknown";
  return "Desktop";
}

/**
 * Parse a raw User-Agent header into a structured device descriptor.
 * Never throws; an empty/invalid UA yields an "Unknown" descriptor.
 */
export function parseDeviceInfo(userAgent: string | null | undefined): DeviceInfo {
  const raw = (userAgent ?? "").trim();
  const ua = raw.slice(0, MAX_UA_LENGTH);
  if (!ua) {
    return { deviceType: "Unknown", os: "Unknown OS", browser: "Unknown browser", userAgent: "" };
  }
  return {
    deviceType: detectDeviceType(ua),
    os: detectOs(ua),
    browser: detectBrowser(ua),
    userAgent: ua,
  };
}

/** Read the User-Agent from a Headers object (request.headers). */
export function deviceInfoFromHeaders(headers: Headers): DeviceInfo {
  return parseDeviceInfo(headers.get("user-agent"));
}

/** Compact one-line summary, e.g. "Mobile · iOS 17 · Safari". */
export function formatDeviceInfo(info: DeviceInfo): string {
  return `${info.deviceType} · ${info.os} · ${info.browser}`;
}