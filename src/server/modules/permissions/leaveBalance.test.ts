// Unit tests for the pure annual-leave balance rules.
// Run with: node --require ts-node/register/transpile-only --test <this file>
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeApprovedLeaveDays,
  computePermissionUsage,
  countRejectedRequests,
  eachDateKey,
  isEligibleWorkingDay,
  isRejectedPenaltyActive,
  weekdayOfKey,
} from "./leaveBalance";

// 2026 calendar anchors (2026-01-01 is a Thursday).
const MON = "2026-01-05";
const TUE = "2026-01-06";
const WED = "2026-01-07";
const FRI = "2026-01-02";
const SAT = "2026-01-03";
const SUN = "2026-01-04";

const NO_HOLIDAYS = new Set<string>();

test("weekdayOfKey maps Saturday=6 and Sunday=0", () => {
  assert.equal(weekdayOfKey(SAT), 6);
  assert.equal(weekdayOfKey(SUN), 0);
  assert.equal(weekdayOfKey(MON), 1);
});

test("isEligibleWorkingDay excludes weekends and holidays", () => {
  assert.equal(isEligibleWorkingDay(MON, NO_HOLIDAYS), true);
  assert.equal(isEligibleWorkingDay(SAT, NO_HOLIDAYS), false);
  assert.equal(isEligibleWorkingDay(SUN, NO_HOLIDAYS), false);
  assert.equal(isEligibleWorkingDay(TUE, new Set([TUE])), false);
});

test("eachDateKey is inclusive and order-independent", () => {
  assert.deepEqual(eachDateKey(MON, WED), [MON, TUE, WED]);
  assert.deepEqual(eachDateKey(WED, MON), [MON, TUE, WED]);
  assert.deepEqual(eachDateKey(MON), [MON]);
});

test("approved: Monday-Friday 3 days => 3", () => {
  assert.equal(computeApprovedLeaveDays([{ fromDate: MON, toDate: WED }], 2026, NO_HOLIDAYS), 3);
});

test("approved: Saturday => 0", () => {
  assert.equal(computeApprovedLeaveDays([{ fromDate: SAT }], 2026, NO_HOLIDAYS), 0);
});

test("approved: Sunday => 0", () => {
  assert.equal(computeApprovedLeaveDays([{ fromDate: SUN }], 2026, NO_HOLIDAYS), 0);
});

test("approved: public holiday => 0", () => {
  assert.equal(computeApprovedLeaveDays([{ fromDate: TUE }], 2026, new Set([TUE])), 0);
});

test("approved: range spanning a weekend counts only weekdays", () => {
  // Fri 01-02 .. Mon 01-05 => Fri + Mon = 2
  assert.equal(computeApprovedLeaveDays([{ fromDate: FRI, toDate: MON }], 2026, NO_HOLIDAYS), 2);
});

test("approved: range spanning a public holiday excludes it", () => {
  // Mon..Wed with Tue a holiday => 2
  assert.equal(computeApprovedLeaveDays([{ fromDate: MON, toDate: WED }], 2026, new Set([TUE])), 2);
});

test("approved: request crossing calendar years counts only current year", () => {
  // 2025-12-30 .. 2026-01-02 => only 2026-01-01 (Thu) + 01-02 (Fri) = 2
  assert.equal(
    computeApprovedLeaveDays([{ fromDate: "2025-12-30", toDate: FRI }], 2026, NO_HOLIDAYS),
    2,
  );
});

test("approved: overlapping/duplicate ranges are de-duplicated", () => {
  const ranges = [
    { fromDate: MON, toDate: TUE },
    { fromDate: TUE, toDate: WED },
    { fromDate: MON, toDate: WED },
  ];
  assert.equal(computeApprovedLeaveDays(ranges, 2026, NO_HOLIDAYS), 3);
});

const NOW = new Date("2026-01-10T12:00:00Z");
const AFTER_24H = new Date(NOW.getTime() - 25 * 60 * 60 * 1000);
const BEFORE_24H = new Date(NOW.getTime() - 23 * 60 * 60 * 1000);

test("isRejectedPenaltyActive: 24h boundary", () => {
  assert.equal(isRejectedPenaltyActive(AFTER_24H, NOW), true);
  assert.equal(isRejectedPenaltyActive(BEFORE_24H, NOW), false);
  assert.equal(isRejectedPenaltyActive(null, NOW), false);
});

test("rejected: one eligible request after 24h => 1", () => {
  const reqs = [{ fromDate: MON, reviewedAt: AFTER_24H }];
  assert.equal(countRejectedRequests(reqs, 2026, NO_HOLIDAYS, NOW), 1);
});

test("rejected: three-day request after 24h => 1 (flat)", () => {
  const reqs = [{ fromDate: MON, toDate: WED, reviewedAt: AFTER_24H }];
  assert.equal(countRejectedRequests(reqs, 2026, NO_HOLIDAYS, NOW), 1);
});

test("rejected: before 24h => 0", () => {
  const reqs = [{ fromDate: MON, reviewedAt: BEFORE_24H }];
  assert.equal(countRejectedRequests(reqs, 2026, NO_HOLIDAYS, NOW), 0);
});

test("rejected: three eligible requests => 3", () => {
  const reqs = [
    { fromDate: MON, reviewedAt: AFTER_24H },
    { fromDate: TUE, reviewedAt: AFTER_24H },
    { fromDate: WED, reviewedAt: AFTER_24H },
  ];
  assert.equal(countRejectedRequests(reqs, 2026, NO_HOLIDAYS, NOW), 3);
});

test("rejected: weekend-only request => 0", () => {
  const reqs = [{ fromDate: SAT, toDate: SUN, reviewedAt: AFTER_24H }];
  assert.equal(countRejectedRequests(reqs, 2026, NO_HOLIDAYS, NOW), 0);
});

test("rejected: holiday-only request => 0", () => {
  const reqs = [{ fromDate: TUE, reviewedAt: AFTER_24H }];
  assert.equal(countRejectedRequests(reqs, 2026, new Set([TUE]), NOW), 0);
});

test("usage: exempt role is untouched 18", () => {
  const u = computePermissionUsage({ role: "boss", approved: 5, rejected: 2, absent: 3 });
  assert.deepEqual(
    { total: u.total, approved: u.approved, rejected: u.rejected, absent: u.absent, used: u.used, remaining: u.remaining },
    { total: 18, approved: 0, rejected: 0, absent: 0, used: 0, remaining: 18 },
  );
  assert.equal(u.exempt, true);
});

test("usage: normal combination", () => {
  const u = computePermissionUsage({ role: "staff", approved: 5, rejected: 2, absent: 3 });
  assert.equal(u.used, 10);
  assert.equal(u.remaining, 8);
  assert.deepEqual(u.breakdown, { approved: 5, rejected: 2, absent: 3 });
});

test("usage: total over 18 clamps used but preserves breakdown", () => {
  const u = computePermissionUsage({ role: "staff", approved: 20, rejected: 0, absent: 0 });
  assert.equal(u.used, 18);
  assert.equal(u.remaining, 0);
  assert.equal(u.approved, 20);
  assert.equal(u.usedPercent, 100);
});

test("usage: remaining never negative", () => {
  const u = computePermissionUsage({ role: "intern", approved: 10, rejected: 5, absent: 10 });
  assert.equal(u.used, 18);
  assert.equal(u.remaining, 0);
});