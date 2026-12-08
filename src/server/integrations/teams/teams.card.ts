// src/server/integrations/teams/teams.card.ts
//
// Adaptive Card builders for Microsoft Teams. Modern clean design with:
//   - Consistent visual hierarchy using containers and spacing
//   - Color-coded status indicators with semantic colors
//   - Icon-prefixed fact rows for better scanability
//   - Rounded containers with subtle emphasis styling
//   - Consistent typography scale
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
  CATEGORY_ICON,
  DECISION_ICON,
  teamsIconElement,
  teamsLogoElement,
  getStatusColor,
  getCategoryColor,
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

const STATUS_META: Record<string, { icon: Record<string, unknown>; label: string }> = {
  present: { icon: teamsIconElement(STATUS_ICON.present), label: "Present" },
  late: { icon: teamsIconElement(STATUS_ICON.late), label: "Late" },
  early: { icon: teamsIconElement(STATUS_ICON.early), label: "Early check-out" },
  absent: { icon: teamsIconElement(STATUS_ICON.absent), label: "Absent" },
  incomplete: { icon: teamsIconElement(STATUS_ICON.incomplete), label: "Incomplete" },
  permission: { icon: teamsIconElement(STATUS_ICON.permission), label: "Permission" },
  "joined event": { icon: teamsIconElement(STATUS_ICON["joined event"]), label: "Joined event" },
  "half day": { icon: teamsIconElement(STATUS_ICON["half day"]), label: "Half day" },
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
    spacing: "Medium",
    separator: false,
  };
}

function columnSet(columns: CardElement[]): CardElement {
  return {
    type: "ColumnSet",
    columns,
    spacing: "Medium",
  };
}

function column(items: CardElement[], width?: string): CardElement {
  return {
    type: "Column",
    items,
    ...(width ? { width } : {}),
  };
}

/** Normalise "2026-11-23" to "23 Nov 2026"; other formats are kept as-is. */
function formatDate(value?: string): string {
  if (!value) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!iso) return value.trim();
  const month = MONTHS[Number(iso[2]) - 1] ?? iso[2];
  return `${Number(iso[3])} ${month} ${iso[1]}`;
}

function truncate(value: string | undefined, max = 180): string {
  if (!value) return "";
  const text = value.trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Escape markdown punctuation in free text rendered inside a TextBlock.
 * Structured values use FactSet (plain text) and do not need this.
 */
function safeText(value: string): string {
  return String(value).replace(/([\\`*_[\]<>~])/g, "\\$1");
}

function statusMeta(status: string) {
  const key = status.trim().toLowerCase();
  return (
    STATUS_META[key] ?? {
      icon: teamsIconElement("status-incomplete.svg"),
      label: key.charAt(0).toUpperCase() + key.slice(1),
    }
  );
}

function noteLabel(note?: string): string {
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
      container([
        textBlock(title, { weight: "Bolder", size: "Medium", color }),
        textBlock(safeText(message), { spacing: "Medium" }),
      ], "emphasis"),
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
      container([
        columnSet([
          column([
            teamsLogoElement(),
            textBlock("Attendance Bot Connected", {
              weight: "Bolder",
              size: "Medium",
              color: "Good",
              spacing: "Small",
            }),
          ], "auto"),
          column([
            textBlock(personal
              ? "This is your personal chat with the Attendance bot. To receive private check-in / check-out reminders, open Profile → Microsoft Teams Notifications in the Attendance app and send the connect command shown there."
              : "The bot is installed. Copy the conversation id and service URL below into the matching TEAMS_*_CONVERSATION_ID and TEAMS_SERVICE_URL environment variables, then redeploy.",
              { size: "Default", isSubtle: true, spacing: "Small" }),
          ], "stretch"),
        ]),
        container([
          textBlock("Conversation ID", { weight: "Bolder", size: "Small", spacing: "Medium" }),
          textBlock(params.conversationId, {
            fontType: "Monospace",
            size: "Small",
            wrap: true,
            color: "Default",
          }),
          textBlock("Service URL", { weight: "Bolder", size: "Small", spacing: "Medium" }),
          textBlock(params.serviceUrl, {
            fontType: "Monospace",
            size: "Small",
            wrap: true,
            color: "Default",
          }),
        ], "emphasis"),
        textBlock(
          "Tip: the conversation id is not the Teams channel id. Use the value shown above.",
          { size: "Small", isSubtle: true, spacing: "Medium" },
        ),
      ], "emphasis"),
    ],
    undefined,
    "Attendance bot connected to Teams",
  );
}

/** Build a header container with category icon and title. */
function buildHeaderContainer(category: string, title: string): CardElement {
  const catColor = getCategoryColor(category);
  const catIcon = teamsIconElement(CATEGORY_ICON[category] || "checkin.svg", 24);

  return container([
    columnSet([
      column([catIcon], "auto"),
      column([
        textBlock(title, {
          weight: "Bolder",
          size: "Medium",
          color: catColor.teams,
          spacing: "None",
        }),
      ], "stretch"),
    ]),
  ], "emphasis");
}

/** Build a status badge container. */
function buildStatusContainer(status: string, note?: string): CardElement[] {
  const meta = statusMeta(status);
  const color = getStatusColor(status);
  const items: CardElement[] = [];

  // Status badge as a colored container
  const statusText = note && note.length <= 30
    ? `${meta.label} · ${note}`
    : meta.label;

  items.push(
    container([
      textBlock(statusText, {
        weight: "Bolder",
        color: color.teams,
        size: "Default",
      }),
    ], "emphasis"),
  );

  if (note && note.length > 30) {
    items.push(
      textBlock(note.charAt(0).toUpperCase() + note.slice(1), {
        size: "Default",
        spacing: "Small",
      }),
    );
  }

  return items;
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
  if (when) facts.push(fact("Time", when));

  let note = truncate(noteLabel(message.note), 60);
  if (status && note.toLowerCase().startsWith(status.label.toLowerCase())) {
    note = note.slice(status.label.length).replace(/^[\s:·—-]+/, "").trim();
  }

  const body: CardElement[] = [
    buildHeaderContainer("attendance", action.label),
    container([factSet(facts)]),
  ];

  // Status section
  if (status) {
    body.push(...buildStatusContainer(message.status, note));
  } else if (note) {
    body.push(
      container([
        textBlock(note.charAt(0).toUpperCase() + note.slice(1), {
          size: "Default",
        }),
      ]),
    );
  }

  const reason = truncate(message.reason);
  if (reason) {
    body.push(
      container([
        factSet([fact("Reason", reason)]),
      ]),
    );
  }

  // Location
  const locationRows = buildLocationFacts(message.location);
  if (locationRows.facts.length > 0) {
    body.push(
      container([
        factSet(locationRows.facts),
      ]),
    );
  }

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

  // Source footer
  if (source) {
    body.push(
      container([
        columnSet([
          column([source.icon], "auto"),
          column([
            textBlock(source.label, {
              size: "Small",
              isSubtle: true,
              spacing: "None",
            }),
          ], "stretch"),
        ]),
      ]),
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
    buildHeaderContainer("correction", "Attendance Correction"),
    container([factSet(facts)]),
  ];

  if (!reviewed && message.id) {
    body.push(
      container([
        textBlock("Comment (optional)", { weight: "Bolder", size: "Small", spacing: "Medium" }),
        {
          type: "Input.Text",
          id: "managerComment",
          placeholder: "Add a comment...",
          isMultiline: true,
          maxLength: 500,
          spacing: "Small",
        },
      ]),
    );
  }

  if (reviewed) {
    const approved = message.status === "approved";
    const color = approved ? "Good" : "Attention";
    const decisionIcon = teamsIconElement(
      approved ? DECISION_ICON.approve : DECISION_ICON.reject,
      20,
    );
    const label = approved ? "Approved" : "Rejected";

    body.push(
      container([
        columnSet([
          column([decisionIcon], "auto"),
          column([
            textBlock(label, {
              weight: "Bolder",
              color,
              size: "Medium",
              spacing: "None",
            }),
          ], "stretch"),
        ]),
      ], "emphasis"),
    );
  } else {
    body.push(
      container([
        columnSet([
          column([teamsIconElement("status-incomplete.png", 20)], "auto"),
          column([
            textBlock("Awaiting review", {
              isSubtle: true,
              spacing: "None",
            }),
          ], "stretch"),
        ]),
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

  const body: CardElement[] = [
    buildHeaderContainer("permission", "Leave Request"),
    container([factSet(facts)]),
  ];

  if (!reviewed && message.id) {
    body.push(
      container([
        textBlock("Comment (optional)", { weight: "Bolder", size: "Small", spacing: "Medium" }),
        {
          type: "Input.Text",
          id: "managerComment",
          placeholder: "Add a comment...",
          isMultiline: true,
          maxLength: 500,
          spacing: "Small",
        },
      ]),
    );
  }

  if (reviewed) {
    const approved = message.status === "approved";
    const color = approved ? "Good" : "Attention";
    const decisionIcon = teamsIconElement(
      approved ? DECISION_ICON.approve : DECISION_ICON.reject,
      20,
    );
    const label = approved ? "Approved" : "Rejected";

    body.push(
      container([
        columnSet([
          column([decisionIcon], "auto"),
          column([
            textBlock(label, {
              weight: "Bolder",
              color,
              size: "Medium",
              spacing: "None",
            }),
          ], "stretch"),
        ]),
      ], "emphasis"),
    );
  } else {
    body.push(
      container([
        columnSet([
          column([teamsIconElement("status-incomplete.png", 20)], "auto"),
          column([
            textBlock("Awaiting review", {
              isSubtle: true,
              spacing: "None",
            }),
          ], "stretch"),
        ]),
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
            data: { action: "approve", scope: "perm", id: message.id },
          },
          {
            type: "Action.Submit",
            title: "Reject",
            style: "destructive",
            data: { action: "reject", scope: "perm", id: message.id },
          },
        ]
      : undefined;

  return card(
    body,
    actions,
    `Leave request — ${message.staffName} — ${span}`,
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
    buildHeaderContainer("reminder", "Attendance Reminder"),
    container([
      textBlock(
        `Hi ${safeText(params.staffName)}, you have not recorded your <b>${safeText(params.eventTypeLabel)}</b> for ${safeText(params.date)}.`,
        { spacing: "Medium" },
      ),
      textBlock(
        "Use the button below to record it now, or open the Attendance app.",
        { isSubtle: true, spacing: "Small" },
      ),
    ]),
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
