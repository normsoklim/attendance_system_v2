// src/lib/branding.ts
//
// Attendance System notification branding.
//
// Centralises the visual identity used across Telegram and Microsoft Teams
// notifications so emojis are replaced with custom SVG icons and the company
// logo. Colours follow the recommended palette:
//   - Blue    -> attendance (check-in / check-out)
//   - Orange  -> correction requests
//   - Purple  -> permission / leave requests
//   - Green   -> present / on-time status
//   - Red     -> absent status
//   - Amber   -> late / early check-out status
//   - Gray    -> incomplete status

const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL || "https://attendancesystemv2.vercel.app";

/** Company logo. Falls back to the existing Law_Firm_Logo.png if no env override. */
export const COMPANY_LOGO_URL =
  process.env.ATTENDANCE_LOGO_URL || `${APP_URL}/Law_Firm_Logo.png`;

/** Base URL for notification SVG icons. */
export const ICON_BASE_URL = `${APP_URL}/icons`;

/** Brand colours (Tailwind-compatible hex values). */
export const BRAND_COLORS = {
  attendance: "#2563EB", // blue
  correction: "#EA580C", // orange
  permission: "#7E22CE", // purple
  present: "#16A34A", // green
  late: "#D97706", // amber
  early: "#EA580C", // orange
  absent: "#DC2626", // red
  incomplete: "#6B7280", // gray
  joinedEvent: "#2563EB", // blue
  halfDay: "#D97706", // amber
} as const;

/** Icon file name per attendance action. */
export const ACTION_ICON: Record<string, string> = {
  morningIn: "checkin.svg",
  lunchOut: "checkout.svg",
  afternoonIn: "checkin.svg",
  endOut: "checkout.svg",
};

/** Icon file name per attendance status. */
export const STATUS_ICON: Record<string, string> = {
  present: "status-present.svg",
  late: "status-late.svg",
  early: "status-early.svg",
  absent: "status-absent.svg",
  incomplete: "status-incomplete.svg",
  permission: "status-permission.svg",
  "joined event": "status-permission.svg",
  "half day": "status-late.svg",
};

/** Icon file name per attendance source. */
export const SOURCE_ICON: Record<string, string> = {
  face: "source-face.svg",
  gps: "source-gps.svg",
  quick: "source-quick.svg",
  qr: "source-qr.svg",
  manual: "source-manual.svg",
  auto: "source-auto.svg",
};

/** Build a full icon URL. */
export function iconUrl(fileName: string): string {
  return `${ICON_BASE_URL}/${fileName}`;
}

/**
 * Build a Telegram HTML `` tag for an icon. Telegram's HTML parse_mode
 * supports inline images, so we render the SVG as a small inline image
 * instead of an emoji.
 */
export function telegramIcon(fileName: string, size = 20): string {
  return `<img src="${iconUrl(fileName)}" width="${size}" height="${size}" alt="" />`;
}

/**
 * Build a Teams Adaptive Card Image element for an icon.
 */
export function teamsIconElement(fileName: string, size = 20): Record<string, unknown> {
  return {
    type: "Image",
    url: iconUrl(fileName),
    width: size,
    height: size,
    altText: "",
    spacing: "None",
  };
}

/**
 * Build a Teams Adaptive Card company logo Image element.
 */
export function teamsLogoElement(): Record<string, unknown> {
  return {
    type: "Image",
    url: COMPANY_LOGO_URL,
    width: 32,
    height: 32,
    altText: "Company logo",
    spacing: "None",
    horizontalAlignment: "Left",
  };
}
