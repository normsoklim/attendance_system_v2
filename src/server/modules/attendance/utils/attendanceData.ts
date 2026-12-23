// src/server/modules/attendance/utils/attendanceData.ts
import { getKhmerHolidays, type KhmerHoliday } from "khmer-chhankitek-calendar";
import type { AttendanceAction, AttendanceRecord, StaffMember } from "@/shared/types";
import { eachDateKey, isEligibleWorkingDay } from "../../permissions/leaveBalance";

export const WORK_RULES = {
  start: "08:00",
  end: "17:00",
  lunch: "12:00",
  earlyCheckInBefore: "07:55",
  onTimeFrom: "07:55",
  onTimeUntil: "08:00",
  lateAt: "08:01",
  lateAfterMinutes: 0,
  dayOff: ["Saturday", "Sunday"],
  checkInWindow: { open: "07:30", close: "11:59" },
  checkOutWindow: { open: "17:00", close: "23:59" },
};

const khmerHolidaysCache = new Map<number, KhmerHoliday[]>();

function getKhmerHolidaysForYear(year: number): KhmerHoliday[] {
  let holidays = khmerHolidaysCache.get(year);
  if (!holidays) {
    holidays = getKhmerHolidays(year);
    khmerHolidaysCache.set(year, holidays);
  }
  return holidays;
}

export function getKhmerPublicHolidaysForYear(year: number): KhmerHoliday[] {
  return getKhmerHolidaysForYear(year).filter((h) => h.type === "public");
}

/** Set of official public-holiday date keys (`YYYY-MM-DD`) for a year. */
export function getPublicHolidayKeys(year: number): Set<string> {
  return new Set(getKhmerPublicHolidaysForYear(year).map((holiday) => holiday.date));
}

/**
 * Set of every non-working Khmer holiday date key (`YYYY-MM-DD`) for a year —
 * public, religious, and traditional/lunar (e.g. Khmer New Year, Pchum Ben,
 * Visakha Bochea). Used so none of these official days off are ever counted as
 * an absence.
 */
export function getNonWorkingHolidayKeys(year: number): Set<string> {
  return new Set(getKhmerHolidaysForYear(year).map((holiday) => holiday.date));
}

export function isKhmerPublicHoliday(dateIso: string): KhmerHoliday | null {
  const year = Number(dateIso.slice(0, 4));
  if (!Number.isFinite(year)) return null;
  const holidays = getKhmerPublicHolidaysForYear(year);
  return holidays.find((h) => h.date === dateIso) || null;
}

/**
 * Lunar / traditional Khmer events (religious & traditional types, e.g.
 * Khmer New Year, Pchum Ben, Visakha Bochea). These are non-working days.
 */
export function isKhmerLunarEvent(dateIso: string): KhmerHoliday | null {
  const year = Number(dateIso.slice(0, 4));
  if (!Number.isFinite(year)) return null;
  const holidays = getKhmerHolidaysForYear(year);
  return (
    holidays.find(
      (h) => h.date === dateIso && (h.type === "religious" || h.type === "traditional"),
    ) || null
  );
}

/**
 * Any Khmer holiday (public, religious, or traditional/lunar) on the given
 * date. Used to treat public holidays & lunar events as non-working days.
 */
export function isKhmerNonWorkingHoliday(dateIso: string): KhmerHoliday | null {
  const year = Number(dateIso.slice(0, 4));
  if (!Number.isFinite(year)) return null;
  const holidays = getKhmerHolidaysForYear(year);
  return holidays.find((h) => h.date === dateIso) || null;
}

export function isDayOff(dateIso: string, weekday: string): boolean {
  if (WORK_RULES.dayOff.includes(weekday)) return true;
  return isKhmerPublicHoliday(dateIso) !== null;
}

export function minutesFromTime(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

/** Minimal record shape needed to score late/early sessions. */
export type LateEarlyRecordLike = {
  morningIn?: string | null;
  lunchOut?: string | null;
  afternoonIn?: string | null;
  endOut?: string | null;
};

// Company schedule thresholds (minutes since midnight, Asia/Phnom_Penh).
// No tolerance: a session is flagged the moment it passes its scheduled minute.
const LATE_EARLY_THRESHOLDS = {
  morningLateAfter: 8 * 60, // 08:00
  lunchStart: 12 * 60, // 12:00
  afternoonLateAfter: 13 * 60 + 30, // 13:30
  endOfDay: 17 * 60, // 17:00
};

/** Parse "HH:MM" (or an ISO timestamp) into minutes since midnight. */
function toMinutesFlexible(value?: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (match) return Number(match[1]) * 60 + Number(match[2]);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.getHours() * 60 + date.getMinutes();
}

/**
 * Weighted late/early score for a set of (already period-scoped) records.
 * Each flagged session (morning or afternoon) = 0.5; a day with both = 1.
 *   morning session: morningIn late (> 08:00) OR lunchOut early (< 12:00)
 *   afternoon session: afternoonIn late (> 13:30) OR endOut early (< 17:00)
 *
 * Display metric only — it does not affect the permission balance.
 */
export function computeLateEarlyDays(records: LateEarlyRecordLike[]): number {
  let total = 0;
  for (const record of records) {
    const morningIn = toMinutesFlexible(record.morningIn);
    const lunchOut = toMinutesFlexible(record.lunchOut);
    const afternoonIn = toMinutesFlexible(record.afternoonIn);
    const endOut = toMinutesFlexible(record.endOut);

    const morningIssue =
      (morningIn != null && morningIn > LATE_EARLY_THRESHOLDS.morningLateAfter) ||
      (lunchOut != null && lunchOut < LATE_EARLY_THRESHOLDS.lunchStart);
    const afternoonIssue =
      (afternoonIn != null && afternoonIn > LATE_EARLY_THRESHOLDS.afternoonLateAfter) ||
      (endOut != null && endOut < LATE_EARLY_THRESHOLDS.endOfDay);

    if (morningIssue) total += 0.5;
    if (afternoonIssue) total += 0.5;
  }
  return total;
}

export function getStatusForCheckIn(time: string): "early" | "present" | "late" {
  const minutes = minutesFromTime(time);
  if (minutes < minutesFromTime(WORK_RULES.earlyCheckInBefore)) return "early";
  if (minutes > minutesFromTime(WORK_RULES.onTimeUntil)) return "late";
  return "present";
}

export function getLateMinutes(time: string): number {
  return Math.max(0, minutesFromTime(time) - minutesFromTime(WORK_RULES.onTimeUntil));
}

/**
 * Per-event timing status, mirroring the "Attendance Rules" table on the
 * Schedules screen. Each of the four daily events has an Early / Normal / Late
 * band; the Normal band is the on-time window and Early/Late fall outside it.
 *
 * There is **no tolerance** around the scheduled minute: the Normal band is the
 * exact scheduled time, so any scan before it is Early and any scan after it is
 * Late.
 *
 *   morningIn   Normal 08:00  (Early < 08:00, Late > 08:00)
 *   lunchOut    Normal 12:00  (Early < 12:00, Late > 12:00)
 *   afternoonIn Normal 13:30  (Early < 13:30, Late > 13:30)
 *   endOut      Normal 17:00  (Early < 17:00, Late > 17:00)
 */
export type AttendanceTimingStatus = "early" | "normal" | "late";

/**
 * Normal (on-time) window [start, end] in minutes-since-midnight per event.
 * `normalStart === normalEnd` because the band is the exact scheduled minute.
 */
const EVENT_TIMING_NORMAL_BANDS: Record<
  AttendanceAction,
  { normalStart: number; normalEnd: number }
> = {
  morningIn: { normalStart: 8 * 60, normalEnd: 8 * 60 },
  lunchOut: { normalStart: 12 * 60, normalEnd: 12 * 60 },
  afternoonIn: { normalStart: 13 * 60 + 30, normalEnd: 13 * 60 + 30 },
  endOut: { normalStart: 17 * 60, normalEnd: 17 * 60 },
};

/**
 * Classify a recorded event time as Early / Normal / Late according to the
 * schedule Attendance Rules. Returns null when the time is missing/unparseable.
 */
export function getEventTimingStatus(
  event: AttendanceAction,
  time?: string | null
): AttendanceTimingStatus | null {
  const minutes = toMinutesFlexible(time);
  if (minutes == null) return null;
  const band = EVENT_TIMING_NORMAL_BANDS[event];
  if (!band) return null;
  if (minutes < band.normalStart) return "early";
  if (minutes > band.normalEnd) return "late";
  return "normal";
}

/**
 * Normalize an event identifier to the shared {@link AttendanceAction} key.
 * Accepts both the client-side literal form ("afternoonIn") and the Prisma
 * enum form ("AFTERNOON_IN") so server services can pass the enum directly
 * without importing Prisma into this shared module.
 */
function normalizeAttendanceAction(event: string): AttendanceAction | null {
  switch (event) {
    case "morningIn":
    case "MORNING_IN":
      return "morningIn";
    case "lunchOut":
    case "LUNCH_OUT":
      return "lunchOut";
    case "afternoonIn":
    case "AFTERNOON_IN":
      return "afternoonIn";
    case "endOut":
    case "END_OF_DAY_OUT":
      return "endOut";
    default:
      return null;
  }
}

/**
 * The "Late after" threshold (minutes since midnight) for an event — i.e. the
 * end of its Normal (on-time) band. A check-in/check-out recorded strictly after
 * this minute is classified as Late and must include a reason. Returns null for
 * an unknown event.
 *
 * Because the Normal band is the exact scheduled minute (no tolerance), this
 * returns the scheduled time itself: 08:00, 12:00, 13:30, 17:00.
 *
 * This is the single source of truth every check-in / check-out feature (QR
 * scan, mobile GPS, quick button, face scan) uses so the Afternoon Session rule
 * (Check In Late after 13:30, Check Out Late after 17:00, ...) is applied
 * identically everywhere. Accepts either the shared literal ("afternoonIn") or
 * the Prisma enum ("AFTERNOON_IN").
 */
export function getEventLateAfterMinutes(event: string): number | null {
  const key = normalizeAttendanceAction(event);
  if (!key) return null;
  const band = EVENT_TIMING_NORMAL_BANDS[key];
  return band ? band.normalEnd : null;
}

/**
 * The "Early before" threshold (minutes since midnight) for an event — i.e. the
 * start of its Normal (on-time) band. A record strictly before this minute is
 * classified as Early. Returns null for an unknown event. Accepts either the
 * shared literal ("afternoonIn") or the Prisma enum ("AFTERNOON_IN").
 */
export function getEventEarlyBeforeMinutes(event: string): number | null {
  const key = normalizeAttendanceAction(event);
  if (!key) return null;
  const band = EVENT_TIMING_NORMAL_BANDS[key];
  return band ? band.normalStart : null;
}

export function formatCheckInLabel(time: string): string {
  const status = getStatusForCheckIn(time);
  if (status === "early") return "Early check in";
  if (status === "present") return "On Time";
  return formatLateLabel(getLateMinutes(time));
}

export function formatLateLabel(minutes: number): string {
  if (minutes <= 0) return "Late";
  if (minutes < 60) return `Late ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `Late ${h}h ${m}m` : `Late ${h}h`;
}

/**
 * Compact timing note for an attendance notification, e.g. "Late 20 min",
 * "On Time", "Early check in" or "Early check out".
 */
export function formatAttendanceTimingNote(
  action: string,
  time?: string | null
): string {
  const key = normalizeAttendanceAction(action);
  const minutes = toMinutesFlexible(time ?? undefined);
  if (!key || minutes == null) return "";

  const status = getEventTimingStatus(key, time ?? undefined);
  if (!status) return "";
  if (status === "normal") return "On Time";
  if (status === "early") {
    return key === "morningIn" || key === "afternoonIn"
      ? "Early check in"
      : "Early check out";
  }

  const lateAfter = getEventLateAfterMinutes(key);
  return lateAfter == null ? "Late" : formatLateLabel(minutes - lateAfter);
}

export function getStaffInitials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function getAbsenceCountingStartDate(staff: StaffMember, records: AttendanceRecord[]) {
  const firstRecordedDate = records
    .filter((record) => record.staffId === staff.id && record.date)
    .map((record) => record.date)
    .sort((a, b) => a.localeCompare(b))[0];

  return firstRecordedDate || staff.joinDate;
}

export function shouldCountAbsenceForDate(staff: StaffMember, records: AttendanceRecord[], date: string) {
  const startDate = getAbsenceCountingStartDate(staff, records);
  return !startDate || date >= startDate;
}

/** Minimal record shape needed to count absences (client & server share this). */
export type AbsenceRecordLike = {
  staffId: string;
  date?: string | null;
  status?: string | null;
};

/** Minimal permission shape needed to exclude approved-leave days. */
export type AbsencePermissionLike = {
  staffId: string;
  status: string;
  fromDate: string;
  toDate?: string;
};

/**
 * Minimal correction shape needed to detect rejected join-event requests. A
 * join-event / official-work day whose correction was rejected is NOT excused
 * and must count as an absence.
 */
export type AbsenceCorrectionLike = {
  staffId: string;
  date: string;
  status: string;
  reason?: string | null;
};

/**
 * The exact set of absence dates the staff UI shows, as a sorted-free list.
 *
 * A day counts as absent when it is a recorded day anywhere in the system, the
 * employee has no record for it, it is on/after their absence-counting start,
 * it is not today-before-the-cutoff, it is not covered by an approved leave,
 * it is not a join-event / official-work day (full OR half day), and it is an
 * eligible working day (Mon–Fri and not an official public holiday). Explicit
 * `absent` records are included only when they fall on an eligible working day.
 *
 * The same function powers the client's "Absent" column and the server's
 * permission balance, so the two can never drift apart.
 */
export function computeAbsentDates(params: {
  staffId: string;
  joinDate: string;
  records: AbsenceRecordLike[];
  permissions: AbsencePermissionLike[];
  corrections?: AbsenceCorrectionLike[];
  period: string;
  todayStr: string;
  isPastCutoffToday: boolean;
  scopedRecords?: AbsenceRecordLike[];
  systemDays?: Set<string>;
  absenceStart?: string;
  holidays?: Set<string>;
}): string[] {
  const {
    staffId, joinDate, records, permissions, period, todayStr, isPastCutoffToday,
  } = params;

  const scoped = params.scopedRecords ?? records.filter((r) => r.staffId === staffId);
  const allRecords = scoped.filter((r) => r.date?.startsWith(period));
  const uniqueRecordedDays = new Set(allRecords.map((r) => r.date));
  const systemDays = params.systemDays
    ?? new Set(records.filter((r) => r.date?.startsWith(period)).map((r) => r.date));

  const firstRecordedDate = records
    .filter((r) => r.staffId === staffId && r.date)
    .map((r) => r.date as string)
    .sort((a, b) => a.localeCompare(b))[0];
  const absenceStart = params.absenceStart || firstRecordedDate || joinDate;

  // Official non-working holidays for the period's year — public, religious and
  // traditional/lunar (e.g. Khmer New Year, Pchum Ben). These are never counted
  // as absences. Callers may pass a pre-computed set to avoid recomputation.
  const holidays = params.holidays
    ?? getNonWorkingHolidayKeys(Number(period.slice(0, 4)));

  // A rejected join-event / official-work correction does NOT excuse the day —
  // it must be counted as an absence. Only event/half-day requests are relevant
  // (a rejected time correction is unrelated to attendance status).
  const rejectedEventDays = new Set(
    (params.corrections ?? [])
      .filter((c) =>
        c.staffId === staffId
        && c.status === "rejected"
        && !!c.reason
        && c.reason.toLowerCase().startsWith("joined event"))
      .map((c) => c.date),
  );

  // A "Join Event" / official-work day (full day = joined_event, or half day =
  // half_day) is a working day for the employee and must never count as absent
  // (no permission deduction), even if an absent row also exists — UNLESS its
  // correction request was rejected, in which case it is treated as absent.
  const joinEventDays = new Set(
    allRecords
      .filter((r) =>
        (r.status === "joined_event" || r.status === "half_day")
        && !rejectedEventDays.has(r.date as string))
      .map((r) => r.date as string),
  );

  const absentDates: string[] = allRecords
    .filter((r) => r.status === "absent")
    .map((r) => r.date as string)
    .filter((dayStr) => !joinEventDays.has(dayStr));

  systemDays.forEach((dayStr) => {
    if (!dayStr) return;
    if (absenceStart && dayStr < absenceStart) return;
    if (joinEventDays.has(dayStr)) return;
    if (!isEligibleWorkingDay(dayStr, holidays)) return;
    if (!uniqueRecordedDays.has(dayStr)) {
      if (dayStr === todayStr && !isPastCutoffToday) return;
      const hadApprovedLeave = permissions.some(
        (p) => p.staffId === staffId && p.status === "approved"
          && dayStr >= p.fromDate && dayStr <= (p.toDate || p.fromDate),
      );
      if (!hadApprovedLeave) absentDates.push(dayStr);
    }
  });

  // Rejected join-event / official-work days count as absences (they have a
  // joined_event/half_day row, so the system-day loop above skips them).
  rejectedEventDays.forEach((dayStr) => {
    if (!dayStr) return;
    if (!dayStr.startsWith(period)) return;
    if (absenceStart && dayStr < absenceStart) return;
    if (dayStr === todayStr && !isPastCutoffToday) return;
    if (!absentDates.includes(dayStr)) absentDates.push(dayStr);
  });

  // Permission (leave) requests: an APPROVED request always excuses the day(s),
  // while a REJECTED request does NOT — those days count as absences. The
  // system-day loop above already covers recorded days; this also catches
  // rejected-leave days that have no attendance record anywhere.
  const approvedLeaveDays = new Set<string>();
  const rejectedLeaveDays = new Set<string>();
  for (const p of permissions) {
    if (p.staffId !== staffId) continue;
    const target = p.status === "approved"
      ? approvedLeaveDays
      : p.status === "rejected"
        ? rejectedLeaveDays
        : null;
    if (!target) continue;
    for (const dayStr of eachDateKey(p.fromDate, p.toDate)) target.add(dayStr);
  }
  rejectedLeaveDays.forEach((dayStr) => {
    if (!dayStr || !dayStr.startsWith(period)) return;
    if (approvedLeaveDays.has(dayStr)) return;
    if (absenceStart && dayStr < absenceStart) return;
    if (dayStr === todayStr && !isPastCutoffToday) return;
    if (uniqueRecordedDays.has(dayStr)) return;
    if (joinEventDays.has(dayStr)) return;
    if (!absentDates.includes(dayStr)) absentDates.push(dayStr);
  });

  // Final guard: never count weekends / public holidays, even if an explicit
  // absent row exists on such a day.
  return absentDates.filter((dayStr) => isEligibleWorkingDay(dayStr, holidays));
}

/** Count of absence days for a user over a period (see {@link computeAbsentDates}). */
export function countAbsentDays(params: Parameters<typeof computeAbsentDates>[0]): number {
  return computeAbsentDates(params).length;
}
