// src/server/integrations/telegram/telegram.message.ts
// Builders for the Telegram notification messages.
//
// Clean text-based design (no emojis, no images):
//   1. Bold header with category and action name
//   2. Structured details using label-value pairs
//   3. Status indicators using bold text
//   4. Subtle footer with capture source
//
// Every dynamic value goes through escapeHtml() because the client sends the
// text with parse_mode = "HTML".

import {
  LEAVE_TYPE_LABELS,
  type AttendanceAction,
  type AttendanceLocation,
  type LeaveType,
} from "@/shared/types";
import { escapeHtml, truncate } from "@/lib/branding";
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

/** Build location rows with verification status. */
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

  if (location.insideApprovedArea === false) {
    rows.push("<i>Outside approved area</i>");
  } else if (Number.isFinite(distanceM) && distanceM >= 0) {
    rows.push("<i>Location verified</i>");
  }

  return rows;
}

/** Build a header line with category and action label. */
function buildHeader(category: string, actionLabel: string): string {
  return `<b>${escapeHtml(category)}</b> - <b>${escapeHtml(actionLabel)}</b>`;
}

/** Build a key-value row. */
function buildRow(label: string, value: string): string {
  return `<b>${escapeHtml(label)}</b>: ${escapeHtml(value)}`;
}

export function buildAttendanceMessage(message: AttendanceTelegramMessage): string {
  const lines: string[] = [];

  // Header
  lines.push(buildHeader("Attendance", message.action));

  // Staff
  lines.push(buildRow("Staff", message.staffName));

  // Date and time
  const when = [
    message.time ? `<b>${escapeHtml(message.time)}</b>` : "",
    formatTelegramDate(message.date),
  ]
    .filter(Boolean)
    .join(" · ");
  if (when) lines.push(buildRow("Time", when));

  // Status
  if (message.status) {
    let note = truncate(noteLabel(message.note), 60);
    if (note.toLowerCase().startsWith(message.status.toLowerCase())) {
      note = note.slice(message.status.length).replace(/^[\s:·—-]+/, "").trim();
    }
    if (note && note.length <= 24) {
      lines.push(
        `<b>${escapeHtml(message.status)}</b>: ${escapeHtml(note)}`,
      );
    } else {
      lines.push(`<b>${escapeHtml(message.status)}</b>`);
      if (note) {
        const sentence = note.charAt(0).toUpperCase() + note.slice(1);
        lines.push(escapeHtml(sentence));
      }
    }
  }

  // Reason
  const reason = truncate(message.reason);
  if (reason) lines.push(buildRow("Reason", reason));

  // Location
  lines.push(...buildLocationRows(message.location));

  // Source
  if (message.source) {
    lines.push(`<i>Source: ${escapeHtml(message.source)}</i>`);
  }

  return lines.join("\n");
}

export function buildCorrectionMessage(message: CorrectionTelegramMessage): string {
  const lines: string[] = [];

  // Header
  lines.push(buildHeader("Attendance Correction", "Correction Request"));

  // Staff
  lines.push(buildRow("Staff", message.staffName));

  // Date
  lines.push(buildRow("Date", formatTelegramDate(message.date)));

  // Requested times
  if (message.requestedCheckIn) {
    lines.push(buildRow("Check-in", message.requestedCheckIn));
  }
  if (message.requestedLunchOut) {
    lines.push(buildRow("Lunch out", message.requestedLunchOut));
  }
  if (message.requestedAfternoonIn) {
    lines.push(buildRow("Afternoon in", message.requestedAfternoonIn));
  }
  if (message.requestedCheckOut) {
    lines.push(buildRow("Check-out", message.requestedCheckOut));
  }

  // Reason
  const reason = truncate(message.reason);
  if (reason) lines.push(buildRow("Reason", reason));

  // Review outcome
  if (message.status === "approved" || message.status === "rejected") {
    const decision = message.status === "approved" ? "Approved" : "Rejected";
    lines.push(`<b>Decision:</b> ${decision}`);

    if (message.reviewedBy) {
      lines.push(buildRow("Reviewed by", message.reviewedBy));
    }

    const comment = truncate(message.managerComment);
    if (comment) lines.push(buildRow("Comment", comment));
  } else {
    lines.push("<i>Status: Awaiting review</i>");
  }

  return lines.join("\n");
}

export function buildPermissionMessage(message: PermissionTelegramMessage): string {
  const leaveType =
    LEAVE_TYPE_LABELS[message.leaveType as LeaveType] ?? message.leaveType;

  const from = formatTelegramDate(message.fromDate);
  const to = formatTelegramDate(message.toDate);
  const span = from && to && to !== from ? `${from} → ${to}` : from || to;

  const lines: string[] = [];

  // Header
  lines.push(buildHeader("Leave Request", "Permission Request"));

  // Staff
  lines.push(buildRow("Staff", message.staffName));

  // Type
  lines.push(buildRow("Type", leaveType));

  // Dates
  lines.push(
    buildRow(
      "Dates",
      `${span} · <b>${message.days}</b> ${message.days === 1 ? "day" : "days"}`,
    ),
  );

  // Return date
  if (message.returnDate) {
    lines.push(buildRow("Return", formatTelegramDate(message.returnDate)));
  }

  // Reason
  const reason = truncate(message.reason);
  if (reason) lines.push(buildRow("Reason", reason));

  // Review outcome
  if (message.status === "approved" || message.status === "rejected") {
    const decision = message.status === "approved" ? "Approved" : "Rejected";
    lines.push(`<b>Decision:</b> ${decision}`);

    if (message.reviewedBy) {
      lines.push(buildRow("Reviewed by", message.reviewedBy));
    }

    const comment = truncate(message.managerComment);
    if (comment) lines.push(buildRow("Comment", comment));
  } else {
    lines.push("<i>Status: Awaiting review</i>");
  }

  return lines.join("\n");
}
