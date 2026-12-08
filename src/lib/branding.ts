// src/lib/branding.ts
//
// Attendance System notification branding.
// Centralises the visual identity used across Telegram and Microsoft Teams
// notifications so emojis are replaced with custom PNG icons and the company
// logo. Colours follow a modern, accessible palette with semantic meaning.

const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL || "https://attendancesystemv2.vercel.app";

/** Company logo. Falls back to the existing Law_Firm_Logo.png if no env override. */
export const COMPANY_LOGO_URL =
  process.env.ATTENDANCE_LOGO_URL || `${APP_URL}/Law_Firm_Logo.png`;

/** Base URL for notification PNG icons. */
export const ICON_BASE_URL = `${APP_URL}/icons`;

/**
 * Modern semantic color palette.
 * Designed for accessibility (WCAG AA contrast) and visual hierarchy.
 * Used consistently across Telegram (HTML colors) and Teams (Adaptive Card colors).
 */
export const BRAND_COLORS = {
  // Primary brand colors
  primary: "#2563EB",       // Blue - attendance actions
  primaryLight: "#DBEAFE",  // Light blue background
  primaryDark: "#1D4ED8",   // Dark blue for emphasis

  // Semantic status colors
  success: "#16A34A",       // Green - present, approved
  successLight: "#DCFCE7",  // Light green background
  warning: "#D97706",       // Amber - late, early checkout, half day
  warningLight: "#FEF3C7",  // Light amber background
  danger: "#DC2626",        // Red - absent, rejected
  dangerLight: "#FEE2E2",   // Light red background
  info: "#2563EB",          // Blue - info, joined event
  infoLight: "#DBEAFE",     // Light blue background
  neutral: "#6B7280",       // Gray - incomplete, default
  neutralLight: "#F3F4F6",  // Light gray background

  // Category colors
  attendance: "#2563EB",    // Blue - check-in/out
  correction: "#EA580C",    // Orange - correction requests
  permission: "#7E22CE",    // Purple - leave requests
  reminder: "#F59E0B",      // Amber - reminders

  // Text colors
  textPrimary: "#111827",   // Near black
  textSecondary: "#4B5563", // Medium gray
  textMuted: "#9CA3AF",     // Light gray
  textInverse: "#FFFFFF",   // White
} as const;

/** Icon file name per attendance action (PNG format). */
export const ACTION_ICON: Record<string, string> = {
  morningIn: "checkin.png",
  lunchOut: "checkout.png",
  afternoonIn: "checkin.png",
  endOut: "checkout.png",
};

/** Icon file name per attendance status (PNG format). */
export const STATUS_ICON: Record<string, string> = {
  present: "status-present.png",
  late: "status-late.png",
  early: "status-early.png",
  absent: "status-absent.png",
  incomplete: "status-incomplete.png",
  permission: "status-permission.png",
  "joined event": "status-permission.png",
  "half day": "status-late.png",
};

/** Icon file name per attendance source (PNG format). */
export const SOURCE_ICON: Record<string, string> = {
  face: "source-face.png",
  gps: "source-gps.png",
  quick: "source-quick.png",
  qr: "source-qr.png",
  manual: "source-manual.png",
  auto: "source-auto.png",
};

/** Category icons for notification types (PNG format). */
export const CATEGORY_ICON: Record<string, string> = {
  attendance: "checkin.png",
  correction: "correction.png",
  permission: "permission.png",
  reminder: "checkin.png",
};

/** Decision icons for approve/reject actions (PNG format). */
export const DECISION_ICON: Record<string, string> = {
  approve: "approve.png",
  reject: "reject.png",
};

/** Build a full icon URL. */
export function iconUrl(fileName: string): string {
  return `${ICON_BASE_URL}/${fileName}`;
}

/**
 * Build a Telegram HTML  tag for an icon.
 * Telegram's HTML parse_mode supports inline images, so we render the PNG
 * as a small inline image instead of an emoji.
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

/**
 * Get the semantic color for a status.
 * Returns both the color name (for Teams) and hex value (for Telegram).
 */
export function getStatusColor(status: string): { teams: string; hex: string } {
  const key = status.trim().toLowerCase();
  const colorMap: Record<string, { teams: string; hex: string }> = {
    present: { teams: "Good", hex: BRAND_COLORS.success },
    late: { teams: "Warning", hex: BRAND_COLORS.warning },
    early: { teams: "Warning", hex: BRAND_COLORS.warning },
    absent: { teams: "Attention", hex: BRAND_COLORS.danger },
    incomplete: { teams: "Default", hex: BRAND_COLORS.neutral },
    permission: { teams: "Accent", hex: BRAND_COLORS.permission },
    "joined event": { teams: "Accent", hex: BRAND_COLORS.info },
    "half day": { teams: "Warning", hex: BRAND_COLORS.warning },
  };
  return colorMap[key] ?? { teams: "Default", hex: BRAND_COLORS.neutral };
}

/**
 * Get the semantic color for a notification category.
 */
export function getCategoryColor(category: string): { teams: string; hex: string } {
  const colorMap: Record<string, { teams: string; hex: string }> = {
    attendance: { teams: "Accent", hex: BRAND_COLORS.attendance },
    correction: { teams: "Warning", hex: BRAND_COLORS.correction },
    permission: { teams: "Accent", hex: BRAND_COLORS.permission },
    reminder: { teams: "Warning", hex: BRAND_COLORS.reminder },
  };
  return colorMap[category] ?? { teams: "Default", hex: BRAND_COLORS.neutral };
}

/**
 * Escape HTML for Telegram messages.
 */
export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, '&quot;');
}

/**
 * Truncate text to a maximum length.
 */
export function truncate(value: string | undefined, max = 180): string {
  if (!value) return "";
  const text = value.trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}
