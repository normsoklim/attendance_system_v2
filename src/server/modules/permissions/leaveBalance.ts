// src/server/modules/permissions/leaveBalance.ts
//
// Pure annual-leave balance calculation. No database or Prisma imports so the
// rules can be unit-tested in isolation and reused by any caller.
//
// Business rules (per employee, per calendar year):
//   • Entitlement: ANNUAL_PERMISSION_DAYS (18) working days.
//   • Only eligible working days consume entitlement: Mon–Fri, excluding
//     official public holidays.
//   • APPROVED leave  → one day per unique eligible working date in the year.
//   • REJECTED leave  → a flat 1 day per request, only 24h after reviewedAt,
//                       and only if the request has ≥1 eligible working day.
//   • ABSENT          → counted elsewhere (see computeAbsentDates) and passed in.
//   • Exempt roles (super_admin, admin, boss) never consume entitlement.
//   • used = min(18, approved + rejected + absent); remaining = max(0, 18 - used).

export const ANNUAL_PERMISSION_DAYS = 18;

const REJECTED_PENALTY_MS = 24 * 60 * 60 * 1000;
const MAX_ITERATED_DAYS = 3660; // ~10 years safety guard for range iteration

export type PermissionRole =
  | "staff"
  | "intern"
  | "not_yet_role"
  | "hr"
  | "admin"
  | "boss"
  | "super_admin";

export type LeaveBalance = {
  total: number;
  approved: number;
  rejected: number;
  absent: number;
  used: number;
  remaining: number;
};

export type PermissionUsage = LeaveBalance & {
  usedPercent: number;
  exempt: boolean;
  breakdown: { approved: number; rejected: number; absent: number };
};

export type LeaveDateRange = { fromDate: string; toDate?: string };

export type RejectedRequest = LeaveDateRange & {
  reviewedAt: Date | string | null;
};

/** Roles that do not consume permission days. */
export function isPermissionExemptRole(role?: string | null): boolean {
  return role === "super_admin" || role === "admin" || role === "boss";
}

/** Map a Prisma RoleName (string value) to the client-facing app role. */
export function toPermissionRole(roleName: string | null | undefined): PermissionRole {
  switch (roleName) {
    case "ADMIN":
      return "boss";
    case "BOSS":
      return "boss";
    case "SUPER_ADMIN":
      return "super_admin";
    case "HR":
      return "hr";
    case "INTERNSHIP":
      return "intern";
    case "STAFF":
      return "staff";
    default:
      return "not_yet_role";
  }
}

/**
 * A rejected request only starts counting 24h after it was reviewed.
 * Returns false when there is no valid reviewedAt timestamp.
 */
export function isRejectedPenaltyActive(
  reviewedAt: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!reviewedAt) return false;
  const reviewed = reviewedAt instanceof Date ? reviewedAt : new Date(reviewedAt);
  if (Number.isNaN(reviewed.getTime())) return false;
  return now.getTime() - reviewed.getTime() >= REJECTED_PENALTY_MS;
}

/** Add `days` to a `YYYY-MM-DD` key using UTC (timezone/DST safe). */
export function addDaysKey(dateKey: string, days: number): string {
  const value = new Date(`${dateKey}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Weekday of a `YYYY-MM-DD` key: 0 = Sunday … 6 = Saturday. */
export function weekdayOfKey(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay();
}

/**
 * Inclusive list of `YYYY-MM-DD` keys between two keys (order-independent).
 * Dates are expected to be normalized to the company timezone already.
 */
export function eachDateKey(fromDate: string, toDate?: string): string[] {
  if (!fromDate) return [];
  const start = toDate && toDate < fromDate ? toDate : fromDate;
  const end = toDate && toDate > fromDate ? toDate : fromDate;
  const keys: string[] = [];
  let cursor = start;
  let guard = 0;
  while (cursor <= end && guard < MAX_ITERATED_DAYS) {
    keys.push(cursor);
    cursor = addDaysKey(cursor, 1);
    guard += 1;
  }
  return keys;
}

/**
 * Central working-day validation. A day is eligible when it is Monday–Friday
 * and not in the supplied public-holiday set.
 *
 * @param dateKey  normalized `YYYY-MM-DD` (company timezone)
 * @param holidays set of public-holiday date keys to exclude
 */
export function isEligibleWorkingDay(dateKey: string, holidays?: Set<string>): boolean {
  const day = weekdayOfKey(dateKey);
  if (day === 0 || day === 6) return false; // Sunday / Saturday
  if (holidays?.has(dateKey)) return false;
  return true;
}

/**
 * Count unique eligible working days covered by APPROVED leave ranges within
 * `year`. Handles multi-month/year ranges, de-duplicates overlaps, and skips
 * weekends and public holidays.
 */
export function computeApprovedLeaveDays(
  ranges: LeaveDateRange[],
  year: number,
  holidays: Set<string>,
): number {
  const prefix = String(year);
  const counted = new Set<string>();
  for (const range of ranges) {
    if (!range.fromDate) continue;
    for (const key of eachDateKey(range.fromDate, range.toDate)) {
      if (!key.startsWith(prefix)) continue;
      if (isEligibleWorkingDay(key, holidays)) counted.add(key);
    }
  }
  return counted.size;
}

/**
 * Count REJECTED requests that deduct one day each. A request counts only when
 * it was reviewed ≥24h ago and contains at least one eligible working day in
 * `year` (weekends/holidays-only requests never count).
 */
export function countRejectedRequests(
  requests: RejectedRequest[],
  year: number,
  holidays: Set<string>,
  now: Date = new Date(),
): number {
  const prefix = String(year);
  let count = 0;
  for (const request of requests) {
    if (!isRejectedPenaltyActive(request.reviewedAt, now)) continue;
    let hasEligibleDay = false;
    for (const key of eachDateKey(request.fromDate, request.toDate)) {
      if (!key.startsWith(prefix)) continue;
      if (isEligibleWorkingDay(key, holidays)) {
        hasEligibleDay = true;
        break;
      }
    }
    if (hasEligibleDay) count += 1;
  }
  return count;
}

const toCount = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

/**
 * Combine the three deduction categories into the final balance. Exempt roles
 * get an untouched 18-day balance. The category breakdown is preserved even
 * when the total exceeds the entitlement (used is clamped, categories are not).
 */
export function computePermissionUsage(input: {
  role?: string | null;
  approved: number;
  rejected: number;
  absent: number;
}): PermissionUsage {
  const total = ANNUAL_PERMISSION_DAYS;
  const exempt = isPermissionExemptRole(input.role);

  const approved = exempt ? 0 : toCount(input.approved);
  const rejected = exempt ? 0 : toCount(input.rejected);
  const absent = exempt ? 0 : toCount(input.absent);

  const totalDeduction = approved + rejected + absent;
  const used = exempt ? 0 : Math.min(total, totalDeduction);
  const remaining = Math.max(0, total - used);
  const usedPercent = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;

  return {
    total, approved, rejected, absent, used, remaining, usedPercent, exempt,
    breakdown: { approved, rejected, absent },
  };
}