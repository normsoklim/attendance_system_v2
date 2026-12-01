// src/features/notifications/utils/attendance-notifications.ts
// Pure derivation of attendance notifications from an attendance record.
//
// Kept free of React so it can be unit-reasoned about (and reused by the
// topbar bell, the sidebar counters, or a future push channel) without pulling
// in the component tree.

import type { PageType } from "@/shared/types";

export type AttendanceNotificationType =
  | "attendance-late"
  | "attendance-checkin"
  | "attendance-checkout";

export type AttendanceNotification = {
  id: string;
  type: AttendanceNotificationType;
  title: string;
  message: string;
  /** ISO timestamp, pinned to +07:00 so "5m ago" stays accurate. */
  timestamp: string;
  read: boolean;
  staffName: string;
  targetPage: PageType;
};

/**
 * The four attendance scans of a day, in order.
 *
 * `morningIn`/`endOut` are the modern field names; `checkIn`/`checkOut` are the
 * legacy aliases kept in sync by the API. Both are accepted so notifications
 * work for records written by either code path.
 */
export const SCAN_SLOTS = [
  { key: "morningIn", legacyKey: "checkIn", label: "Check-in" },
  { key: "lunchOut", legacyKey: "lunchOut", label: "Lunch check-out" },
  { key: "afternoonIn", legacyKey: "afternoonIn", label: "Afternoon check-in" },
  { key: "endOut", legacyKey: "checkOut", label: "Check-out" },
] as const;

export type ScanSlot = (typeof SCAN_SLOTS)[number];

export type AttendanceRecordLike = {
  date: string;
  status: string;
  morningIn?: string;
  lunchOut?: string;
  afternoonIn?: string;
  endOut?: string;
  checkIn?: string;
  checkOut?: string;
};

/** Resolve a slot's time, preferring the modern field over the legacy alias. */
function slotTime(record: AttendanceRecordLike, slot: ScanSlot): string | undefined {
  const modern = record[slot.key];
  if (typeof modern === "string" && modern) return modern;

  const legacy = record[slot.legacyKey];
  return typeof legacy === "string" && legacy ? legacy : undefined;
}

/**
 * Build one notification per recorded scan.
 *
 * A record with no scans (e.g. an auto-absent row) yields no notifications —
 * there is nothing that happened to report.
 */
export function buildScanNotifications(params: {
  record: AttendanceRecordLike;
  staffName: string;
  /** Distinguishes "att-<staffId>" (boss/HR view) from "my-att" (own view). */
  idPrefix: string;
  readIds: string[];
  targetPage: PageType;
  /** "You" for the employee's own view, the staff name for boss/HR. */
  subject: string;
}): AttendanceNotification[] {
  const { record, staffName, idPrefix, readIds, targetPage, subject } = params;
  const items: AttendanceNotification[] = [];

  SCAN_SLOTS.forEach((slot) => {
    const time = slotTime(record, slot);
    if (!time) return;

    const id = `${idPrefix}-${slot.key}-${record.date}`;
    const isLate = slot.key === "morningIn" && record.status === "late";
    // "lunchOut" and "endOut" are departures; the other two are arrivals.
    const isCheckout = slot.key === "lunchOut" || slot.key === "endOut";

    items.push({
      id,
      type: isLate
        ? "attendance-late"
        : isCheckout
          ? "attendance-checkout"
          : "attendance-checkin",
      title: isLate ? "Late Check-in" : slot.label,
      message: isLate
        ? `${subject} checked in late at ${time}`
        : `${subject} ${isCheckout ? "checked out" : "checked in"} at ${time}`,
      timestamp: new Date(`${record.date}T${time}:00+07:00`).toISOString(),
      read: readIds.includes(id),
      staffName,
      targetPage,
    });
  });

  return items;
}