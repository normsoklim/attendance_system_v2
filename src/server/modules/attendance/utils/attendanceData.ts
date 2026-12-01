// src/server/modules/attendance/utils/attendanceData.ts
import { getKhmerHolidays, type KhmerHoliday } from "khmer-chhankitek-calendar";
import type { AttendanceRecord, StaffMember } from "@/shared/types";
import { isEligibleWorkingDay } from "../../permissions/leaveBalance";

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
const LATE_EARLY_THRESHOLDS = {
  morningLateAfter: 8 * 60 + 15, // 08:15
  lunchStart: 12 * 60, // 12:00
  afternoonLateAfter: 13 * 60 + 15, // 13:15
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
 *   morning session: morningIn late (> 08:15) OR lunchOut early (< 12:00)
 *   afternoon session: afternoonIn late (> 13:15) OR endOut early (< 17:00)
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
 * The exact set of absence dates the staff UI shows, as a sorted-free list.
 *
 * A day counts as absent when it is a recorded day anywhere in the system, the
 * employee has no record for it, it is on/after their absence-counting start,
 * it is not today-before-the-cutoff, it is not covered by an approved leave,
 * it is not a join-event day, and it is an eligible working day (Mon–Fri and
 * not an official public holiday). Explicit `absent` records are included only
 * when they fall on an eligible working day.
 *
 * The same function powers the client's "Absent" column and the server's
 * permission balance, so the two can never drift apart.
 */
export function computeAbsentDates(params: {
  staffId: string;
  joinDate: string;
  records: AbsenceRecordLike[];
  permissions: AbsencePermissionLike[];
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

  // Official public holidays for the period's year (used to skip non-working
  // days). Callers may pass a pre-computed set to avoid recomputation.
  const holidays = params.holidays
    ?? getPublicHolidayKeys(Number(period.slice(0, 4)));

  // A "Join Event" day is a working day for the employee and must never count
  // as absent (no permission deduction), even if an absent row also exists.
  const joinEventDays = new Set(
    allRecords.filter((r) => r.status === "joined_event").map((r) => r.date as string),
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

  // Final guard: never count weekends / public holidays, even if an explicit
  // absent row exists on such a day.
  return absentDates.filter((dayStr) => isEligibleWorkingDay(dayStr, holidays));
}

/** Count of absence days for a user over a period (see {@link computeAbsentDates}). */
export function countAbsentDays(params: Parameters<typeof computeAbsentDates>[0]): number {
  return computeAbsentDates(params).length;
}
