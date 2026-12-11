// src/server/integrations/teams/teams.card.ts
//
// Adaptive Card builders for Microsoft Teams. The content mirrors the Telegram
// message builders (same icons, labels, dates and facts) but uses Adaptive Card
// 1.5 JSON so Teams renders a native card with Approve / Reject buttons.
//
// User-controlled values are placed in FactSet values or escaped before being
// interpolated into a TextBlock, so a staff name / reason cannot break the card
// layout or inject markdown links.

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
  teamsIconElement,
  teamsLogoElement,
} from "@/lib/branding";
import type {
  AttendanceSource,
  AttendanceTeamsMessage,
  CorrectionTeamsMessage,
  PermissionTeamsMessage,
} from "./teams.types";

type CardElement = Record<string, unknown>;
type CardAction = Record<string, unknown>;

export type TeamsAdaptiveCard = {
  $schema: string;
  type: "AdaptiveCard";
  version: string;
  body: CardElement[];
  actions?: CardAction[];
  msteams?: Record<string, unknown>;
  fallbackText?: string;
  speak?: string;
};

/** Extra button attached to the attendance reminder card. */
export type TeamsAttendanceAction = {
  userId: string;
  intent: "check-in" | "check-out";
};

const ACTION_META: Record<AttendanceAction, { icon: Record<string, unknown>; label: string }> = {
  morningIn: { icon: teamsIconElement(ACTION_ICON.morningIn), label: "Morning Check-In" },
  lunchOut: { icon: teamsIconElement(ACTION_ICON.lunchOut), label: "Lunch Check-Out" },
  afternoonIn: { icon: teamsIconElement(ACTION_ICON.afternoonIn), label: "Afternoon Check-In" },
  endOut: { icon: teamsIconElement(ACTION_ICON.endOut), label: "End-of-Day Check-Out" },
};

const STATUS_META: Record<string, { icon: Record<string, unknown>; label: string; color: string }> = {
  present: { icon: teamsIconElement(STATUS_ICON.present), label: "Present", color: "Good" },
  late: { icon: teamsIconElement(STATUS_ICON.late), label: "Late", color: "Warning" },
  early: { icon: teamsIconElement(STATUS_ICON.early), label: "Early check-out", color: "Warning" },
  absent: { icon: teamsIconElement(STATUS_ICON.absent), label: "Absent", color: "Attention" },
  incomplete: { icon: teamsIconElement(STATUS_ICON.incomplete), label: "Incomplete", color: "Default" },
  permission: { icon: teamsIconElement(STATUS_ICON.permission), label: "Permission", color: "Accent" },
  "joined event": { icon: teamsIconElement(STATUS_ICON["joined event"]), label: "Joined event", color: "Accent" },
  "half day": { icon: teamsIconElement(STATUS_ICON["half day"]), label: "Half day", color: "Warning" },
};

const SOURCE_META: Record<AttendanceSource, { icon: Record<string, unknown>; label: string }> = {
  face: { icon: teamsIconElement(SOURCE_ICON.face), label: "Face recognition" },
  gps: { icon: teamsIconElement(SOURCE_ICON.gps), label: "Mobile GPS" },
  quick: { icon: teamsIconElement(SOURCE_ICON.quick), label: "Quick check-in / out" },
  qr: { icon: teamsIconElement(SOURCE_ICON.qr), label: "QR scan" },
  manual: { icon: teamsIconElement(SOURCE_ICON.manual), label: "Manual entry" },
  auto: { icon: teamsIconElement(SOURCE_ICON.auto), label: "Automatic" },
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

function textBlock(
  text: string,
  options: Record<string, unknown> = {},
): CardElement {
  return { type: "TextBlock", text, wrap: true, ...options };
}

function fact(title: string, value: string) {
  return { title, value };
}

function factSet(facts: Array<{ title: string; value: string }>): CardElement {
  return { type: "FactSet", facts };
}

function container(items: CardElement[], style?: string): CardElement {
  return {
    type: "Container",
    ...(style ? { style } : {}),
    items,
  };
}

/** Normalise "2026-11-23" to "23 Nov 2026"; other formats are kept as-is. */
function formatDate(value?: string) {
  if (!value) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!iso) return value.trim();
  const month = MONTHS[Number(iso[2]) - 1] ?? iso[2];
  return `${Number(iso[3])} ${month} ${iso[1]}`;
}

function truncate(value: string | undefined, max = 180) {
  if (!value) return "";
  const text = value.trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Escape markdown punctuation in free text rendered inside a TextBlock.
 * Structured values use FactSet (plain text) and do not need this.
 */
function safeText(value: string) {
  return String(value).replace(/([\\`*_[\]<>~])/g, "\\$1");
}

function statusMeta(status: string) {
  const key = status.trim().toLowerCase();
  return (
    STATUS_META[key] ?? {
      icon: teamsIconElement("status-incomplete.svg"),
      label: key.charAt(0).toUpperCase() + key.slice(1),
      color: "Default",
    }
  );
}

function noteLabel(note?: string) {
  if (!note) return "";
  const firstNote = note.replace(/^in-/, "").split(" · ")[0].trim();
  if (note.includes("out-Early")) return "Early check out";
  if (firstNote.startsWith("Early check in")) return "Early check in";
  if (firstNote.toLowerCase() === "on time") return "On Time";
  return firstNote.replace(/^out-/, "");
}

function card(body: CardElement[], actions?: CardAction[], fallbackText?: string): TeamsAdaptiveCard {
  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.5",
    body,
    ...(actions && actions.length > 0 ? { actions } : {}),
    msteams: { width: "Full" },
    ...(fallbackText ? { fallbackText } : {}),
  };
}

/** A simple informational card used for connection confirmations and errors. */
export function buildTeamsNoticeCard(
  title: string,
  message: string,
  tone: "good" | "warning" | "attention" | "default" = "default",
): TeamsAdaptiveCard {
  const color =
    tone === "good"
      ? "Good"
      : tone === "warning"
        ? "Warning"
        : tone === "attention"
          ? "Attention"
          : "Default";

  return card(
    [
      textBlock(title, { weight: "Bolder", size: "Medium", color }),
      textBlock(safeText(message), { spacing: "Medium" }),
    ],
    undefined,
    `${title} ${message}`,
  );
}

/**
 * Installation/setup card. Shows the Bot Framework conversation id + service
 * URL so an administrator can copy them into TEAMS_*_CONVERSATION_ID and
 * TEAMS_SERVICE_URL.
 */
export function buildTeamsSetupCard(params: {
  conversationId: string;
  serviceUrl: string;
  conversationType?: string;
}): TeamsAdaptiveCard {
  const personal = params.conversationType === "personal";

  return card(
    [
      textBlock("Attendance bot connected to Teams", {
        weight: "Bolder",
        size: "Medium",
        color: "Good",
      }),
      textBlock(
        personal
          ? "This is your personal chat with the Attendance bot. To receive private check-in / check-out reminders, open Profile → Microsoft Teams Notifications in the Attendance app and send the connect command shown there."
          : "The bot is installed. Copy the conversation id and service URL below into the matching TEAMS_*_CONVERSATION_ID and TEAMS_SERVICE_URL environment variables, then redeploy.",
        { spacing: "Medium" },
      ),
      container(
        [
          textBlock("Conversation ID", { weight: "Bolder", spacing: "Medium" }),
          textBlock(params.conversationId, {
            fontType: "Monospace",
            size: "Small",
            wrap: true,
          }),
          textBlock("Service URL", { weight: "Bolder", spacing: "Medium" }),
          textBlock(params.serviceUrl, {
            fontType: "Monospace",
            size: "Small",
            wrap: true,
          }),
        ],
        "emphasis",
      ),
      textBlock(
        "Tip: the conversation id is not the Teams channel id. Use the value shown above.",
        { size: "Small", isSubtle: true, spacing: "Medium" },
      ),
    ],
    undefined,
    "Attendance bot connected to Teams",
  );
}

export function buildAttendanceCard(message: AttendanceTeamsMessage): TeamsAdaptiveCard {
  const action = ACTION_META[message.action] ?? {
    icon: teamsIconElement("checkin.svg"),
    label: message.action,
  };
  const status = message.status ? statusMeta(message.status) : null;
  const source = message.source ? SOURCE_META[message.source] : null;

  const facts = [fact("Staff", message.staffName)];

  const when = [
    message.time ? message.time : "",
    formatDate(message.date),
  ]
    .filter(Boolean)
    .join(" · ");
  if (when) facts.push(fact("When", when));

  let note = truncate(noteLabel(message.note), 60);
  if (status && note.toLowerCase().startsWith(status.label.toLowerCase())) {
    note = note.slice(status.label.length).replace(/^[\s:·—-]+/, "").trim();
  }

  if (status) {
    facts.push(
      fact(
        "Status",
        note ? `${status.label} · ${note}` : status.label,
      ),
    );
  } else if (note) {
    facts.push(fact("Note", note));
  }

  const reason = truncate(message.reason);
  if (reason) facts.push(fact("Reason", reason));

  const locationRows = buildLocationFacts(message.location);
  facts.push(...locationRows.facts);

  const body: CardElement[] = [
    textBlock(action.label, {
      weight: "Bolder",
      size: "Medium",
    }),
    container([factSet(facts)]),
  ];

  if (locationRows.mapsUrl) {
    body.push(
      textBlock(
        locationRows.verified ? "Location verified" : "Outside the approved area",
        {
          size: "Small",
          color: locationRows.verified ? "Good" : "Warning",
          spacing: "Small",
        },
      ),
    );
  }

  if (source) {
    body.push(
      textBlock(source.label, {
        size: "Small",
        isSubtle: true,
        spacing: "Medium",
      }),
    );
  }

  return card(
    body,
    locationRows.mapsUrl
      ? [
          {
            type: "Action.OpenUrl",
            title: "Open in Maps",
            url: locationRows.mapsUrl,
          },
        ]
      : undefined,
    `${action.label} — ${message.staffName}`,
  );
}

function buildLocationFacts(location?: AttendanceLocation): {
  facts: Array<{ title: string; value: string }>;
  mapsUrl?: string;
  verified: boolean;
} {
  if (!location) return { facts: [], verified: false };

  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);
  const hasCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude);
  const name = location.nearestName?.trim();
  if (!hasCoordinates && !name) return { facts: [], verified: false };

  const details: string[] = [];
  const distanceM = Number(location.distanceM);
  if (Number.isFinite(distanceM) && distanceM >= 0) {
    details.push(`${Math.round(distanceM)} m`);
  }
  const accuracyM = Number(location.accuracyM);
  if (Number.isFinite(accuracyM) && accuracyM >= 0) {
    details.push(`±${Math.round(accuracyM)} m`);
  }

  const facts: Array<{ title: string; value: string }> = [
    fact(
      "Location",
      `${name || (hasCoordinates ? "Pinned location" : "Unknown")}${details.length ? ` · ${details.join(" · ")}` : ""}`,
    ),
  ];

  return {
    facts,
    mapsUrl: hasCoordinates
      ? `https://www.google.com/maps?q=${latitude},${longitude}`
      : undefined,
    verified: location.insideApprovedArea !== false,
  };
}

export function buildCorrectionCard(message: CorrectionTeamsMessage): TeamsAdaptiveCard {
  const facts = [
    fact("Staff", message.staffName),
    fact("Date", formatDate(message.date)),
  ];

  if (message.requestedCheckIn) {
    facts.push(fact("Check-in", message.requestedCheckIn));
  }
  if (message.requestedLunchOut) {
    facts.push(fact("Lunch out", message.requestedLunchOut));
  }
  if (message.requestedAfternoonIn) {
    facts.push(fact("Afternoon in", message.requestedAfternoonIn));
  }
  if (message.requestedCheckOut) {
    facts.push(fact("Check-out", message.requestedCheckOut));
  }

  const reason = truncate(message.reason);
  if (reason) facts.push(fact("Reason", reason));

  const reviewed = message.status === "approved" || message.status === "rejected";
  if (reviewed) {
    if (message.reviewedBy) facts.push(fact("Reviewed by", message.reviewedBy));
    const comment = truncate(message.managerComment);
    if (comment) facts.push(fact("Comment", comment));
  }

  const body: CardElement[] = [
    textBlock("Attendance Correction", { weight: "Bolder", size: "Medium" }),
    container([factSet(facts)]),
  ];

  if (reviewed) {
    const approved = message.status === "approved";
    body.push(
      textBlock(approved ? "Approved" : "Rejected", {
        weight: "Bolder",
        color: approved ? "Good" : "Attention",
        spacing: "Medium",
      }),
    );
  } else {
    body.push(
      textBlock("Awaiting review", {
        isSubtle: true,
        spacing: "Medium",
      }),
    );
  }

  if (!reviewed && message.id) {
    // Single-line input (no isMultiline) so the field stays compact in
    // Teams instead of rendering as a tall multi-row textarea. Matches
    // the permission card below; the 250-char limit is unchanged.
    body.push(
      container([
        textBlock("Comment (optional)", {
          size: "Small",
          isSubtle: true,
          spacing: "Small",
        }),
        {
          type: "Input.Text",
          id: "managerComment",
          placeholder: "Add a comment...",
          maxLength: 250,
          spacing: "Small",
        },
      ]),
    );
  }

  const actions =
    !reviewed && message.id
      ? [
          {
            type: "Action.Submit",
            title: "Approve",
            style: "positive",
            data: { action: "approve", scope: "corr", id: message.id },
          },
          {
            type: "Action.Submit",
            title: "Reject",
            style: "destructive",
            data: { action: "reject", scope: "corr", id: message.id },
          },
        ]
      : undefined;

  return card(
    body,
    actions,
    `Attendance correction — ${message.staffName} — ${formatDate(message.date)}`,
  );
}

export function buildPermissionCard(message: PermissionTeamsMessage): TeamsAdaptiveCard {
  const leaveType =
    LEAVE_TYPE_LABELS[message.leaveType as LeaveType] ?? message.leaveType;

  const from = formatDate(message.fromDate);
  const to = formatDate(message.toDate);
  const span = from && to && to !== from ? `${from} → ${to}` : from || to;

  const facts = [
    fact("Staff", message.staffName),
    fact("Type", leaveType),
    fact(
      "Dates",
      `${span} · ${message.days} ${message.days === 1 ? "day" : "days"}`,
    ),
  ];

  if (message.returnDate) {
    facts.push(fact("Return", formatDate(message.returnDate)));
  }

  const reason = truncate(message.reason);
  if (reason) facts.push(fact("Reason", reason));

  const reviewed = message.status === "approved" || message.status === "rejected";
  if (reviewed) {
    if (message.reviewedBy) facts.push(fact("Reviewed by", message.reviewedBy));
    const comment = truncate(message.managerComment);
    if (comment) facts.push(fact("Comment", comment));
  }

  const isSickLeave = message.leaveType === "sick";

  const body: CardElement[] = [
    textBlock(isSickLeave ? "Sick Leave Request" : "Leave Request", {
      weight: "Bolder",
      size: "Medium",
    }),
    container([factSet(facts)]),
  ];

  // Sick leave document: a tidy square-cornered thumbnail in a labelled
  // "Medical certificate" section, plus a "View document" button for the
  // full-size file. Never use style "Person" here — Teams crops that to a
  // circle. style "Default" keeps the document's own (square/rectangular)
  // shape, and size "Medium" stops it stretching full-width and pushing
  // Approve / Reject below the fold. The thumbnail itself is clickable.
  // Action.OpenUrl must live in the card's top-level `actions` array — placing
  // it inside `body` produces an invalid Adaptive Card that Teams rejects.
  const documentActions: CardAction[] = [];
  if (message.documentUrl && isSickLeave) {
    const isImage = /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(message.documentUrl.split("?")[0]);
    body.push(
      container(
        [
          textBlock("Medical certificate", {
            weight: "Bolder",
            size: "Small",
            spacing: "Medium",
          }),
          isImage
            ? {
                type: "Image",
                url: message.documentUrl,
                alt: "Sick leave medical certificate",
                style: "Default",
                size: "Medium",
                horizontalAlignment: "Left",
                spacing: "Small",
                selectAction: {
                  type: "Action.OpenUrl",
                  url: message.documentUrl,
                },
              }
            : textBlock("Attached document", {
                size: "Small",
                isSubtle: true,
                spacing: "Small",
              }),
        ],
        "emphasis",
      ),
    );
    documentActions.push({
      type: "Action.OpenUrl",
      title: "View document",
      url: message.documentUrl,
    });
  }

  if (reviewed) {
    const approved = message.status === "approved";
    body.push(
      textBlock(approved ? "Approved" : "Rejected", {
        weight: "Bolder",
        color: approved ? "Good" : "Attention",
        spacing: "Medium",
      }),
    );
  } else {
    body.push(
      textBlock("Awaiting review", {
        isSubtle: true,
        spacing: "Medium",
      }),
    );
  }

  if (!reviewed && message.id) {
    body.push(
      textBlock("Comment (optional)", {
        size: "Small",
        isSubtle: true,
        spacing: "Medium",
      }),
      {
        type: "Input.Text",
        id: "managerComment",
        placeholder: "Add a comment...",
        maxLength: 250,
        spacing: "Small",
      },
    );
  }

  const actions: CardAction[] = [];
  if (!reviewed && message.id) {
    actions.push(
      {
        type: "Action.Submit",
        title: "Approve",
        style: "positive",
        data: { action: "approve", scope: "perm", id: message.id },
      },
      {
        type: "Action.Submit",
        title: "Reject",
        style: "destructive",
        data: { action: "reject", scope: "perm", id: message.id },
      },
    );
  }
  // Keep the document link available even after the request is reviewed.
  actions.push(...documentActions);

  return card(
    body,
    actions,
    `${isSickLeave ? "Sick leave" : "Leave"} request — ${message.staffName} — ${span}`,
  );
}

/**
 * 1:1 attendance reminder card. Includes an Open app button and, when the
 * linked user id is known, a one-tap Check in / Check out Action.Submit.
 */
export function buildAttendanceReminderCard(params: {
  staffName: string;
  eventTypeLabel: string;
  date: string;
  appUrl?: string;
  userId?: string;
  intent?: "check-in" | "check-out";
}): TeamsAdaptiveCard {
  const body: CardElement[] = [
    textBlock("Attendance Reminder", {
      weight: "Bolder",
      size: "Medium",
      color: "Warning",
    }),
    textBlock(
      `Hi ${safeText(params.staffName)}, you have not recorded your **${safeText(params.eventTypeLabel)}** for ${safeText(params.date)}.`,
      { spacing: "Medium" },
    ),
    textBlock(
      "Use the button below to record it now, or open the Attendance app.",
      { isSubtle: true, spacing: "Small" },
    ),
  ];

  const actions: CardAction[] = [];
  if (params.userId && params.intent) {
    actions.push({
      type: "Action.Submit",
      title: params.intent === "check-in" ? "Check in" : "Check out",
      style: "positive",
      data: {
        action: "attendance",
        intent: params.intent,
        userId: params.userId,
      },
    });
  }
  if (params.appUrl) {
    actions.push({
      type: "Action.OpenUrl",
      title: "Open Attendance App",
      url: params.appUrl,
    });
  }

  return card(
    body,
    actions,
    `Attendance reminder — ${params.eventTypeLabel} — ${params.date}`,
  );
}

/** Card shown after an attendance reminder button is tapped. */
export function buildAttendanceResultCard(
  success: boolean,
  message: string,
): TeamsAdaptiveCard {
  return buildTeamsNoticeCard(
    success ? "Attendance recorded" : "Not recorded",
    message,
    success ? "good" : "warning",
  );
}
