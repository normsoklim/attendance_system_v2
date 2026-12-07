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
import {
  ACTION_ICON,
  STATUS_ICON,
  SOURCE_ICON,
  telegramIcon,
} from "@/lib/branding";
import type {
  AttendanceSource,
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

const ACTION_META: Record<AttendanceAction, { icon: string; label: string }> = {
  morningIn: { icon: telegramIcon(ACTION_ICON.morningIn), label: "Morning Check-In" },
  lunchOut: { icon: telegramIcon(ACTION_ICON.lunchOut), label: "Lunch Check-Out" },
  afternoonIn: { icon: telegramIcon(ACTION_ICON.afternoonIn), label: "Afternoon Check-In" },
  endOut: { icon: telegramIcon(ACTION_ICON.endOut), label: "End-of-Day Check-Out" },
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

const SOURCE_META: Record<AttendanceSource, { icon: string; label: string }> = {
  face: { icon: telegramIcon(SOURCE_ICON.face), label: "Face recognition" },
  gps: { icon: telegramIcon(SOURCE_ICON.gps), label: "Mobile GPS" },
  quick: { icon: telegramIcon(SOURCE_ICON.quick), label: "Quick check-in / out" },
  qr: { icon: telegramIcon(SOURCE_ICON.qr), label: "QR scan" },
  manual: { icon: telegramIcon(SOURCE_ICON.manual), label: "Manual entry" },
  auto: { icon: telegramIcon(SOURCE_ICON.auto), label: "Automatic" },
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

  if (note.includes("out-Early")) return "Early check out";
  if (firstNote.startsWith("Early check in")) return "Early check in";
  if (firstNote.toLowerCase() === "on time") return "On Time";

  return firstNote.replace(/^out-/, "");
}

/** Compact "📍 place · 12 m · ±5 m" row plus a verification badge. */
function buildLocationRows(location?: AttendanceLocation) {
  if (!location) return [];

  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);
  const hasCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude);
  const name = location.nearestName?.trim();

  if (!hasCoordinates && !name) return [];

  const place = hasCoordinates
    ? `<a href="https://www.google.com/maps?q=${latitude},${longitude}">${escapeHtml(
        name || "Open in Maps",
      )}</a>`
    : escapeHtml(name as string);

  const details: string[] = [];

  const distanceM = Number(location.distanceM);
  if (Number.isFinite(distanceM) && distanceM >= 0) {
    details.push(`${Math.round(distanceM)} m`);
  }

  const accuracyM = Number(location.accuracyM);
  if (Number.isFinite(accuracyM) && accuracyM >= 0) {
    details.push(`±${Math.round(accuracyM)} m`);
  }

  const rows = [
    `${details.length ? `${place} · ${details.join(" · ")}` : place}`,
  ];

  // Only claim a verified location when a real distance was measured.
  if (location.insideApprovedArea === false) {
    rows.push("<i>Outside the approved area</i>");
  } else if (Number.isFinite(distanceM) && distanceM >= 0) {
    rows.push("<i>Location verified</i>");
  }

  return rows;
}

export function buildAttendanceMessage(message: AttendanceTelegramMessage) {
  const action = ACTION_META[message.action] ?? {
    icon: "🕒",
    label: message.action,
  };
  const status = message.status ? statusMeta(message.status) : null;
  const source = message.source ? SOURCE_META[message.source] : null;

  const rows: string[] = [`<b>${escapeHtml(message.staffName)}</b>`];

  const when = [
    message.time ? `<b>${escapeHtml(message.time)}</b>` : "",
    formatTelegramDate(message.date),
  ]
    .filter(Boolean)
    .join(" · ");
  if (when) rows.push(when);

  // A note that merely repeats the status ("Late" + "Late 4 min") is noise, so
  // the leading status word is stripped and the note is dropped when nothing
  // is left. "Late 4 min" therefore renders as "Late · 4 min".
  let note = truncate(noteLabel(message.note), 60);
  if (status && note.toLowerCase().startsWith(status.label.toLowerCase())) {
    note = note.slice(status.label.length).replace(/^[\s:·—-]+/, "").trim();
  }

  if (status && note && note.length <= 24) {
    rows.push(
      `${status.icon} <b>${escapeHtml(status.label)}</b> · ${escapeHtml(note)}`,
    );
  } else {
    if (status) rows.push(`${status.icon} <b>${escapeHtml(status.label)}</b>`);
    if (note) {
      const sentence = note.charAt(0).toUpperCase() + note.slice(1);
      rows.push(escapeHtml(sentence));
    }
  }

  const reason = truncate(message.reason);
  if (reason) rows.push(escapeHtml(reason));

  rows.push(...buildLocationRows(message.location));

  const card = rows.filter(Boolean).join("\n");
  const footer = source
    ? `\n${source.icon} <i>${escapeHtml(source.label)}</i>`
    : "";

  return `${action.icon} <b>${escapeHtml(
    action.label,
  )}</b>\n<blockquote>${card}</blockquote>${footer}`;
}

export function buildCorrectionMessage(message: CorrectionTelegramMessage) {
  const rows = [
    `<b>${escapeHtml(message.staffName)}</b>`,
    escapeHtml(formatTelegramDate(message.date)),
  ];

  if (message.requestedCheckIn) {
    rows.push(`Check-in <b>${escapeHtml(message.requestedCheckIn)}</b>`);
  }
  if (message.requestedLunchOut) {
    rows.push(`Lunch out <b>${escapeHtml(message.requestedLunchOut)}</b>`);
  }
  if (message.requestedAfternoonIn) {
    rows.push(`Afternoon in <b>${escapeHtml(message.requestedAfternoonIn)}</b>`);
  }
  if (message.requestedCheckOut) {
    rows.push(`Check-out <b>${escapeHtml(message.requestedCheckOut)}</b>`);
  }

  const reason = truncate(message.reason);
  if (reason) rows.push(escapeHtml(reason));

  // Review outcome: render a decision card instead of the pending request.
  if (message.status === "approved" || message.status === "rejected") {
    const approved = message.status === "approved";
    const decision = approved
      ? { icon: "", label: "Approved" }
      : { icon: "", label: "Rejected" };

    if (message.reviewedBy) {
      rows.push(escapeHtml(message.reviewedBy));
    }

    const comment = truncate(message.managerComment);
    if (comment) rows.push(escapeHtml(comment));

    return `<b>Attendance Correction</b>\n<blockquote>${rows.join(
      "\n",
    )}</blockquote>\n${decision.label}`;
  }

  return `<b>Attendance Correction</b>\n<blockquote>${rows.join(
    "\n",
  )}</blockquote>\n<i>Awaiting review</i>`;
}

export function buildPermissionMessage(message: PermissionTelegramMessage) {
  const leaveType =
    LEAVE_TYPE_LABELS[message.leaveType as LeaveType] ?? message.leaveType;

  const from = formatTelegramDate(message.fromDate);
  const to = formatTelegramDate(message.toDate);
  const span = from && to && to !== from ? `${from} → ${to}` : from || to;

  const rows = [
    `<b>${escapeHtml(message.staffName)}</b>`,
    escapeHtml(leaveType),
    `${escapeHtml(span)} · <b>${message.days}</b> ${
      message.days === 1 ? "day" : "days"
    }`,
  ];

  if (message.returnDate) {
    rows.push(`Return ${escapeHtml(formatTelegramDate(message.returnDate))}`);
  }

  const reason = truncate(message.reason);
  if (reason) rows.push(escapeHtml(reason));

  // Review outcome: render a decision card instead of the pending request.
  if (message.status === "approved" || message.status === "rejected") {
    const approved = message.status === "approved";
    const decision = approved
      ? { icon: "", label: "Approved" }
      : { icon: "", label: "Rejected" };

    if (message.reviewedBy) {
      rows.push(escapeHtml(message.reviewedBy));
    }

    const comment = truncate(message.managerComment);
    if (comment) rows.push(escapeHtml(comment));

    return `<b>Leave Request</b>\n<blockquote>${rows.join(
      "\n",
    )}</blockquote>\n${decision.label}`;
  }

  return `<b>Leave Request</b>\n<blockquote>${rows.join(
    "\n",
  )}</blockquote>\n<i>Awaiting review</i>`;
}
