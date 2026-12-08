// src/server/integrations/telegram/telegram.message.ts
// Builders for the Telegram notification messages.
//
// Modern clean design principles (no emojis):
//   1. Bold header with category icon and action name
//   2. Structured card using blockquote with label-prefixed rows
//   3. Status indicators using bold text
//   4. Subtle footer with capture source
//   5. Consistent spacing and visual hierarchy
//
// Every dynamic value goes through escapeHtml() because the client sends the
// text with parse_mode = "HTML".
//
// Telegram HTML parse_mode supports only:
//   <b>, <strong> - bold
//   <i>, <em> - italic
//   <u>, <ins> - underline
//   , <strike>, <del> - strikethrough
//   <a href="..."> - links
//   <code> - inline code
//   <pre> - pre-formatted code
//   <blockquote> - block quotes
// Custom <span style="..."> is NOT supported.
//
// All messages are designed to work as photo captions (sendPhoto) as well as
// regular text messages (sendMessage). The icon is rendered as an inline image
// at the top of the message.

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
  CATEGORY_ICON,
  DECISION_ICON,
  telegramIcon,
  escapeHtml,
  truncate,
} from "@/lib/branding";
import type {
  AttendanceSource,
  AttendanceTelegramMessage,
  CorrectionTelegramMessage,
  PermissionTelegramMessage,
} from "./telegram.types";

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
function formatTelegramDate(value?: string): string {
  if (!value) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!iso) return value.trim();
  const month = MONTHS[Number(iso[2]) - 1] ?? iso[2];
  return `${Number(iso[3])} ${month} ${iso[1]}`;
}

const ACTION_META: Record<AttendanceAction, { icon: string; label: string }> = {
  morningIn: { icon: telegramIcon(ACTION_ICON.morningIn), label: "Morning Check-In" },
  lunchOut: { icon: telegramIcon(ACTION_ICON.lunchOut), label: "Lunch Check-Out" },
  afternoonIn: { icon: telegramIcon(ACTION_ICON.afternoonIn), label: "Afternoon Check-In" },
  endOut: { icon: telegramIcon(ACTION_ICON.endOut), label: "End-of-Day Check-Out" },
};

const STATUS_META: Record<string, { icon: string; label: string }> = {
  present: { icon: telegramIcon(STATUS_ICON.present), label: "Present" },
  late: { icon: telegramIcon(STATUS_ICON.late), label: "Late" },
  early: { icon: telegramIcon(STATUS_ICON.early), label: "Early check-out" },
  absent: { icon: telegramIcon(STATUS_ICON.absent), label: "Absent" },
  incomplete: { icon: telegramIcon(STATUS_ICON.incomplete), label: "Incomplete" },
  permission: { icon: telegramIcon(STATUS_ICON.permission), label: "Permission" },
  "joined event": { icon: telegramIcon(STATUS_ICON["joined event"]), label: "Joined event" },
  "half day": { icon: telegramIcon(STATUS_ICON["half day"]), label: "Half day" },
};

const SOURCE_META: Record<AttendanceSource, { icon: string; label: string }> = {
  face: { icon: telegramIcon(SOURCE_ICON.face), label: "Face recognition" },
  gps: { icon: telegramIcon(SOURCE_ICON.gps), label: "Mobile GPS" },
  quick: { icon: telegramIcon(SOURCE_ICON.quick), label: "Quick check-in / out" },
  qr: { icon: telegramIcon(SOURCE_ICON.qr), label: "QR scan" },
  manual: { icon: telegramIcon(SOURCE_ICON.manual), label: "Manual entry" },
  auto: { icon: telegramIcon(SOURCE_ICON.auto), label: "Automatic" },
};

/** Decision icons for approve/reject actions. */
const DECISION_META: Record<string, { icon: string; label: string }> = {
  approved: { icon: telegramIcon(DECISION_ICON.approve), label: "Approved" },
  rejected: { icon: telegramIcon(DECISION_ICON.reject), label: "Rejected" },
};

/** Turn a stored note ("in-On Time", "out-Early · …") into a short label. */
function noteLabel(note?: string): string {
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

/** Build location rows with verification badge. */
function buildLocationRows(location?: AttendanceLocation): string[] {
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
    rows.push("<i>Outside approved area</i>");
  } else if (Number.isFinite(distanceM) && distanceM >= 0) {
    rows.push("<i>Location verified</i>");
  }

  return rows;
}

/** Build a header line with category icon and action label. */
function buildHeader(category: string, actionLabel: string): string {
  const catIcon = telegramIcon(CATEGORY_ICON[category] || "checkin.png", 22);
  return `${catIcon} <b>${escapeHtml(actionLabel)}</b>`;
}

/** Build a key-value row with icon prefix. */
function buildRow(icon: string, label: string, value: string): string {
  return `${icon} <b>${escapeHtml(label)}</b> ${escapeHtml(value)}`;
}

/** Build a simple row without icon. */
function buildSimpleRow(label: string, value: string): string {
  return `<b>${escapeHtml(label)}</b> ${escapeHtml(value)}`;
}

export function buildAttendanceMessage(message: AttendanceTelegramMessage): string {
  const action = ACTION_META[message.action] ?? {
    icon: telegramIcon("checkin.png"),
    label: message.action,
  };
  const status = message.status ? STATUS_META[message.status.trim().toLowerCase()] : null;
  const source = message.source ? SOURCE_META[message.source] : null;

  const rows: string[] = [];

  // Staff name as the first row
  rows.push(buildRow(telegramIcon("source-manual.png", 18), "Staff", message.staffName));

  // Date and time
  const when = [
    message.time ? `<b>${escapeHtml(message.time)}</b>` : "",
    formatTelegramDate(message.date),
  ]
    .filter(Boolean)
    .join(" · ");
  if (when) rows.push(buildSimpleRow("Time", when));

  // Status with note
  let note = truncate(noteLabel(message.note), 60);
  if (status && note.toLowerCase().startsWith(status.label.toLowerCase())) {
    note = note.slice(status.label.length).replace(/^[\s:·—-]+/, "").trim();
  }

  if (status) {
    const statusText = `<b>${escapeHtml(status.label)}</b>`;
    if (note && note.length <= 24) {
      rows.push(`${status.icon} ${statusText} · ${escapeHtml(note)}`);
    } else {
      rows.push(`${status.icon} ${statusText}`);
      if (note) {
        const sentence = note.charAt(0).toUpperCase() + note.slice(1);
        rows.push(escapeHtml(sentence));
      }
    }
  } else if (note) {
    const sentence = note.charAt(0).toUpperCase() + note.slice(1);
    rows.push(escapeHtml(sentence));
  }

  // Reason
  const reason = truncate(message.reason);
  if (reason) rows.push(buildSimpleRow("Reason", reason));

  // Location
  rows.push(...buildLocationRows(message.location));

  // Build the card content
  const card = rows.filter(Boolean).join("\n");

  // Footer with source
  const footer = source
    ? `\n${source.icon} <i>${escapeHtml(source.label)}</i>`
    : "";

  const header = buildHeader("attendance", action.label);

  return `${header}\n<blockquote>${card}</blockquote>${footer}`;
}

export function buildCorrectionMessage(message: CorrectionTelegramMessage): string {
  const rows: string[] = [
    buildRow(telegramIcon("source-manual.png", 18), "Staff", message.staffName),
    buildSimpleRow("Date", formatTelegramDate(message.date)),
  ];

  if (message.requestedCheckIn) {
    rows.push(buildRow(telegramIcon(ACTION_ICON.morningIn), "Check-in", message.requestedCheckIn));
  }
  if (message.requestedLunchOut) {
    rows.push(buildRow(telegramIcon(ACTION_ICON.lunchOut), "Lunch out", message.requestedLunchOut));
  }
  if (message.requestedAfternoonIn) {
    rows.push(buildRow(telegramIcon(ACTION_ICON.afternoonIn), "Afternoon in", message.requestedAfternoonIn));
  }
  if (message.requestedCheckOut) {
    rows.push(buildRow(telegramIcon(ACTION_ICON.endOut), "Check-out", message.requestedCheckOut));
  }

  const reason = truncate(message.reason);
  if (reason) rows.push(buildSimpleRow("Reason", reason));

  // Review outcome: render a decision card instead of the pending request.
  if (message.status === "approved" || message.status === "rejected") {
    const decision = DECISION_META[message.status];

    if (message.reviewedBy) {
      rows.push(buildSimpleRow("Reviewed by", message.reviewedBy));
    }

    const comment = truncate(message.managerComment);
    if (comment) rows.push(buildSimpleRow("Comment", comment));

    const card = rows.filter(Boolean).join("\n");
    const header = buildHeader("correction", "Attendance Correction");
    const decisionLine = `\n${decision.icon} <b>${decision.label}</b>`;

    return `${header}\n<blockquote>${card}</blockquote>${decisionLine}`;
  }

  const card = rows.filter(Boolean).join("\n");
  const header = buildHeader("correction", "Attendance Correction");
  const pending = `\n<i>Awaiting review</i>`;

  return `${header}\n<blockquote>${card}</blockquote>${pending}`;
}

export function buildPermissionMessage(message: PermissionTelegramMessage): string {
  const leaveType =
    LEAVE_TYPE_LABELS[message.leaveType as LeaveType] ?? message.leaveType;

  const from = formatTelegramDate(message.fromDate);
  const to = formatTelegramDate(message.toDate);
  const span = from && to && to !== from ? `${from} → ${to}` : from || to;

  const rows: string[] = [
    buildRow(telegramIcon("source-manual.png", 18), "Staff", message.staffName),
    buildSimpleRow("Type", leaveType),
    buildSimpleRow("Dates", `${span} · <b>${message.days}</b> ${message.days === 1 ? "day" : "days"}`),
  ];

  if (message.returnDate) {
    rows.push(buildSimpleRow("Return", formatTelegramDate(message.returnDate)));
  }

  const reason = truncate(message.reason);
  if (reason) rows.push(buildSimpleRow("Reason", reason));

  // Review outcome: render a decision card instead of the pending request.
  if (message.status === "approved" || message.status === "rejected") {
    const decision = DECISION_META[message.status];

    if (message.reviewedBy) {
      rows.push(buildSimpleRow("Reviewed by", message.reviewedBy));
    }

    const comment = truncate(message.managerComment);
    if (comment) rows.push(buildSimpleRow("Comment", comment));

    const card = rows.filter(Boolean).join("\n");
    const header = buildHeader("permission", "Leave Request");
    const decisionLine = `\n${decision.icon} <b>${decision.label}</b>`;

    return `${header}\n<blockquote>${card}</blockquote>${decisionLine}`;
  }

  const card = rows.filter(Boolean).join("\n");
  const header = buildHeader("permission", "Leave Request");
  const pending = `\n<i>Awaiting review</i>`;

  return `${header}\n<blockquote>${card}</blockquote>${pending}`;
}
