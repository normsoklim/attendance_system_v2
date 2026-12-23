// src/server/integrations/telegram/telegram.message.ts
// Builders for the Telegram notification messages.
//
// Layout rules (clean + modern):
//   1. One title line   -> icon + bold action name.
//   2. One quoted card  -> every detail as an icon-prefixed row (no "- Key : value").
//   3. One quiet footer -> italic capture source (face / GPS / quick / QR ...).
//
// Every dynamic value goes through escapeHtml() because the client sends the
// text with parse_mode = "HTML".

import {
  LEAVE_TYPE_LABELS,
  type AttendanceAction,
  type AttendanceLocation,
  type LeaveType,
} from "@/shared/types";
import { STATUS_ICON, telegramIcon } from "@/lib/branding";
import type {
  AttendanceTelegramMessage,
  CorrectionTelegramMessage,
  PermissionTelegramMessage,
} from "./telegram.types";

/**
 * Escape a value for Telegram's HTML parse mode.
 *
 * The entity strings are assembled at runtime so this source file never holds a
 * literal entity that an editor or formatter could decode back into a raw
 * angle bracket / ampersand.
 */
const AMP = String.fromCharCode(38);

const HTML_ESCAPES: Record<string, string> = {
  "&": `${AMP}amp;`,
  "<": `${AMP}lt;`,
  ">": `${AMP}gt;`,
  '"': `${AMP}quot;`,
};

function escapeHtml(value: string) {
  return String(value).replace(/[&<>"]/g, (char) => HTML_ESCAPES[char] ?? char);
}

/** Keep free-text fields short enough to stay readable inside the card. */
function truncate(value: string | undefined, max = 180) {
  if (!value) return "";
  const text = value.trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

const ACTION_FIELD_LABEL: Record<AttendanceAction, string> = {
  morningIn: "Morning Check-In",
  lunchOut: "Lunch Check-Out",
  afternoonIn: "Afternoon Check-In",
  endOut: "End-of-Day Check-Out",
};

const STATUS_META: Record<string, { icon: string; label: string; color: string }> = {
  present: { icon: telegramIcon(STATUS_ICON.present), label: "Present", color: "#16A34A" },
  late: { icon: telegramIcon(STATUS_ICON.late), label: "Late", color: "#D97706" },
  early: { icon: telegramIcon(STATUS_ICON.early), label: "Early check-out", color: "#EA580C" },
  absent: { icon: telegramIcon(STATUS_ICON.absent), label: "Absent", color: "#DC2626" },
  incomplete: { icon: telegramIcon(STATUS_ICON.incomplete), label: "Incomplete", color: "#6B7280" },
  permission: { icon: telegramIcon(STATUS_ICON.permission), label: "Permission", color: "#7E22CE" },
  "joined event": { icon: telegramIcon(STATUS_ICON["joined event"]), label: "Joined event", color: "#2563EB" },
  "half day": { icon: telegramIcon(STATUS_ICON["half day"]), label: "Half day", color: "#D97706" },
};

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Normalise "2026-11-23" to "23 Nov 2026"; other formats are kept as-is. */
function formatTelegramDate(value?: string) {
  if (!value) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!iso) return value.trim();
  const month = MONTHS[Number(iso[2]) - 1] ?? iso[2];
  return `${Number(iso[3])} ${month} ${iso[1]}`;
}

function statusMeta(status: string) {
  const key = status.trim().toLowerCase();
  return (
    STATUS_META[key] ?? {
      icon: telegramIcon("status-incomplete.svg"),
      label: key.charAt(0).toUpperCase() + key.slice(1),
      color: "#6B7280",
    }
  );
}

/** Turn a stored note ("in-On Time", "out-Early · …") into a short label. */
function noteLabel(note?: string) {
  if (!note) return "";

  const firstNote = note
    .replace(/^in-/, "")
    .split(" · ")[0]
    .trim();

  if (note.includes("out-Early")) return "Early out";
  if (firstNote.startsWith("Early in")) return "Early in";
  if (firstNote.toLowerCase() === "on time") return "On Time";

  return firstNote.replace(/^out-/, "");
}

/** "Place (https://www.google.com/maps?q=lat,lng)" for the Location field. */
function formatLocationValue(location?: AttendanceLocation) {
  if (!location) return "";

  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);
  const hasCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude);
  const name = location.nearestName?.trim();

  if (!hasCoordinates && !name) return "";

  const mapsUrl = hasCoordinates
    ? `https://www.google.com/maps?q=${latitude},${longitude}`
    : "";
  const label = name || (hasCoordinates ? "Pinned location" : "");

  if (!mapsUrl) return escapeHtml(label);
  const url = escapeHtml(mapsUrl);
  return `${escapeHtml(label)} (<a href="${url}">${url}</a>)`;
}

export function buildAttendanceMessage(message: AttendanceTelegramMessage) {
  const actionLabel =
    ACTION_FIELD_LABEL[message.action] ?? message.action;
  const status = message.status ? statusMeta(message.status) : null;
  const note = truncate(noteLabel(message.note), 60);
  const reason = truncate(message.reason);
  const location = formatLocationValue(message.location);

  const isCheckIn =
    message.action === "morningIn" || message.action === "afternoonIn";

  const rows = [
    `<b>${escapeHtml(actionLabel)}</b>`,
    `- Name : ${escapeHtml(message.staffName)}`,
    message.time
      ? `- ${isCheckIn ? "Check In" : "Check Out"} : ${escapeHtml(message.time)}`
      : "",
    message.date ? `- Date : ${escapeHtml(message.date.trim())}` : "",
    status ? `- Status : ${escapeHtml(status.label)}` : "",
    note ? `- Note : ${escapeHtml(note)}` : "",
    reason ? `- Reason : ${escapeHtml(reason)}` : "",
    location ? `- Location : ${location}` : "",
  ].filter(Boolean);

  return rows.join("\n");
}

export function buildCorrectionMessage(message: CorrectionTelegramMessage) {
  const rows = [
    `<b>Attendance Correction</b>`,
    `- Name : ${escapeHtml(message.staffName)}`,
    `- Date : ${escapeHtml(formatTelegramDate(message.date))}`,
  ];

  if (message.requestedCheckIn) {
    rows.push(`- Check In : ${escapeHtml(message.requestedCheckIn)}`);
  }
  if (message.requestedLunchOut) {
    rows.push(`- Check Out : ${escapeHtml(message.requestedLunchOut)}`);
  }
  if (message.requestedAfternoonIn) {
    rows.push(`- Afternoon In : ${escapeHtml(message.requestedAfternoonIn)}`);
  }
  if (message.requestedCheckOut) {
    rows.push(`- Check Out : ${escapeHtml(message.requestedCheckOut)}`);
  }

  const reason = truncate(message.reason);
  if (reason) rows.push(`- Reason : ${escapeHtml(reason)}`);

  // Review outcome: render a decision card instead of the pending request.
  if (message.status === "approved" || message.status === "rejected") {
    const approved = message.status === "approved";
    const decision = approved ? "Approved" : "Rejected";

    if (message.reviewedBy) {
      rows.push(`- Reviewed By : ${escapeHtml(message.reviewedBy)}`);
    }

    const comment = truncate(message.managerComment);
    if (comment) rows.push(`- Comment : ${escapeHtml(comment)}`);

    return `${rows.join("\n")}\n${decision}`;
  }

  return `${rows.join("\n")}\nAwaiting review`;
}

export function buildPermissionMessage(message: PermissionTelegramMessage) {
  const leaveType =
    LEAVE_TYPE_LABELS[message.leaveType as LeaveType] ?? message.leaveType;

  const from = formatTelegramDate(message.fromDate);
  const to = formatTelegramDate(message.toDate);
  const span = from && to && to !== from ? `${from} → ${to}` : from || to;

  const rows = [
    `<b>Leave Request</b>`,
    `- Name : ${escapeHtml(message.staffName)}`,
    `- Leave Type : ${escapeHtml(leaveType)}`,
    `- Date : ${escapeHtml(span)}`,
    `- Days : ${message.days} ${message.days === 1 ? "day" : "days"}`,
  ];

  if (message.returnDate) {
    rows.push(`- Return Date : ${escapeHtml(formatTelegramDate(message.returnDate))}`);
  }

  const reason = truncate(message.reason);
  if (reason) rows.push(`- Reason : ${escapeHtml(reason)}`);

  // Review outcome: render a decision card instead of the pending request.
  if (message.status === "approved" || message.status === "rejected") {
    const decision = message.status === "approved" ? "Approved" : "Rejected";

    if (message.reviewedBy) {
      rows.push(`- Reviewed By : ${escapeHtml(message.reviewedBy)}`);
    }

    const comment = truncate(message.managerComment);
    if (comment) rows.push(`- Comment : ${escapeHtml(comment)}`);

    return `${rows.join("\n")}\n${decision}`;
  }

  return `${rows.join("\n")}\nAwaiting review`;
}
