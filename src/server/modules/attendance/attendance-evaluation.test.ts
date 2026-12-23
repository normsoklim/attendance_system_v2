// src/server/modules/attendance/attendance-evaluation.test.ts
// Covers the independent per-session attendance rules:
//   Rule 1  No morning check-in -> Morning ABSENT, Lunch NOT_ELIGIBLE
//   Rule 2  Lunch only eligible with a morning check-in
//   Rule 3  Afternoon check-in -> daily PRESENT even if morning ABSENT
//   Rule 4  No afternoon check-in -> End-of-Day NOT_ELIGIBLE, no AUTO checkout
//   Rule 5  Forgotten check-out stays PENDING until 20:00, then AUTO at 17:00
// Run with: npm run test:attendance-evaluation

import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateAttendance } from "./attendance-evaluation";
import { calculateWorkingHoursFromEvents } from "./attendance-calculator";
import {
  calculateAttendanceStatus,
  calculateMobileAttendanceStatus,
} from "./attendance-status";
import { AttendanceStatus } from "@prisma/client";

const at = (time: string) => new Date(`2026-12-11T${time}:00+07:00`);
const none = {
  morningCheckIn: null,
  lunchCheckOut: null,
  afternoonCheckIn: null,
  endOfDayCheckOut: null,
};

test("Rule 3: afternoon-only day -> Morning ABSENT, Lunch NOT_ELIGIBLE, daily PRESENT", () => {
  const r = evaluateAttendance(
    { ...none, afternoonCheckIn: at("13:05") },
    at("14:00"),
  );
  assert.equal(r.morningStatus, "ABSENT");
  assert.equal(r.lunchStatus, "NOT_ELIGIBLE");
  assert.equal(r.afternoonStatus, "PRESENT");
  assert.equal(r.endOfDayStatus, "PENDING");
  assert.equal(r.dailyStatus, "PRESENT");
  assert.equal(r.shouldAutoCheckout, false);
});

test("Rule 5: afternoon-only + no checkout at 20:30 -> AUTO checkout stamped 17:00", () => {
  const r = evaluateAttendance(
    { ...none, afternoonCheckIn: at("13:05") },
    at("20:30"),
  );
  assert.equal(r.dailyStatus, "PRESENT");
  assert.equal(r.endOfDayStatus, "AUTO_CHECKOUT_REQUIRED");
  assert.equal(r.shouldAutoCheckout, true);
  assert.equal(r.autoCheckoutSource, "AUTO");
  assert.equal(r.autoCheckoutTime?.toISOString(), at("17:00").toISOString());
});

test("Rule 5: before 20:00 the checkout stays PENDING (no AUTO at 17:00/18:00)", () => {
  const r = evaluateAttendance(
    { ...none, morningCheckIn: at("08:00"), afternoonCheckIn: at("13:00") },
    at("18:00"),
  );
  assert.equal(r.endOfDayStatus, "PENDING");
  assert.equal(r.shouldAutoCheckout, false);
  assert.equal(r.autoCheckoutTime, null);
  assert.equal(r.dailyStatus, "PRESENT");
});

test("Rule 4: morning-only day -> Afternoon ABSENT, End-of-Day NOT_ELIGIBLE, daily PRESENT, never AUTO", () => {
  const r = evaluateAttendance(
    { ...none, morningCheckIn: at("08:00"), lunchCheckOut: at("12:00") },
    at("21:00"),
  );
  assert.equal(r.morningStatus, "PRESENT");
  assert.equal(r.lunchStatus, "PRESENT");
  assert.equal(r.afternoonStatus, "ABSENT");
  assert.equal(r.endOfDayStatus, "NOT_ELIGIBLE");
  assert.equal(r.endOfDayEligible, false);
  assert.equal(r.shouldAutoCheckout, false);
  assert.equal(r.dailyStatus, "PRESENT");
});

test("Absent/Absent -> daily ABSENT after 17:00, End-of-Day NOT_ELIGIBLE", () => {
  const r = evaluateAttendance(none, at("18:00"));
  assert.equal(r.morningStatus, "ABSENT");
  assert.equal(r.lunchStatus, "NOT_ELIGIBLE");
  assert.equal(r.afternoonStatus, "ABSENT");
  assert.equal(r.endOfDayStatus, "NOT_ELIGIBLE");
  assert.equal(r.dailyStatus, "ABSENT");
  assert.equal(r.shouldAutoCheckout, false);
});

test("Present/Present + manual checkout -> COMPLETED, no AUTO", () => {
  const r = evaluateAttendance(
    {
      morningCheckIn: at("08:00"),
      lunchCheckOut: at("12:00"),
      afternoonCheckIn: at("13:00"),
      endOfDayCheckOut: at("17:30"),
    },
    at("21:00"),
  );
  assert.equal(r.endOfDayStatus, "COMPLETED");
  assert.equal(r.shouldAutoCheckout, false);
  assert.equal(r.dailyStatus, "PRESENT");
});

test("Rule 2: missed lunch checkout does not change afternoon status", () => {
  const r = evaluateAttendance(
    { ...none, morningCheckIn: at("08:00"), afternoonCheckIn: at("13:00") },
    at("14:00"),
  );
  assert.equal(r.lunchStatus, "MISSED");
  assert.equal(r.afternoonStatus, "PRESENT");
  assert.equal(r.dailyStatus, "PRESENT");
});

test("Morning still PENDING before noon when no scan yet", () => {
  const r = evaluateAttendance(none, at("09:30"));
  assert.equal(r.morningStatus, "PENDING");
  assert.equal(r.dailyStatus, "PENDING");
});

test("Working hours are per-session: afternoon-only day is a 4h half day", () => {
  const r = calculateWorkingHoursFromEvents({
    morningIn: null,
    lunchOut: null,
    afternoonIn: at("13:00"),
    endOut: at("17:00"),
  });
  assert.equal(r.morningMinutes, 0);
  assert.equal(r.afternoonMinutes, 240);
  assert.equal(r.totalMinutes, 240);
  // All four scans are still missing, so the day is not "complete"...
  assert.equal(r.isComplete, false);
  // ...but it is a legitimate half day, so it counts and needs only 4h.
  assert.equal(r.isHalfDay, true);
  assert.equal(r.isCountable, true);
  assert.equal(r.requiredWorkMinutes, 240);
});

test("Working hours are per-session: morning-only day is a 4h half day", () => {
  const r = calculateWorkingHoursFromEvents({
    morningIn: at("08:00"),
    lunchOut: at("12:00"),
    afternoonIn: null,
    endOut: null,
  });
  assert.equal(r.morningMinutes, 240);
  assert.equal(r.afternoonMinutes, 0);
  assert.equal(r.totalMinutes, 240);
  assert.equal(r.isHalfDay, true);
  assert.equal(r.isCountable, true);
  assert.equal(r.requiredWorkMinutes, 240);
});

test("Working hours: a session that started but never finished is not a half day", () => {
  const r = calculateWorkingHoursFromEvents({
    morningIn: at("08:00"),
    lunchOut: null,
    afternoonIn: null,
    endOut: null,
  });
  assert.equal(r.isHalfDay, false);
  assert.equal(r.isCountable, false);
  assert.equal(r.requiredWorkMinutes, 480);
});

test("Working hours: full day still equals 8 hours", () => {
  const r = calculateWorkingHoursFromEvents({
    morningIn: at("08:00"),
    lunchOut: at("12:00"),
    afternoonIn: at("13:00"),
    endOut: at("17:00"),
  });
  assert.equal(r.totalMinutes, 480);
  assert.equal(r.isComplete, true);
  assert.equal(r.isHalfDay, false);
  assert.equal(r.isCountable, true);
  assert.equal(r.requiredWorkMinutes, 480);
});

test("Daily status calculators: afternoon-only scan flips ABSENT -> PRESENT", () => {
  const base = {
    hasMorningIn: false,
    hasLunchOut: false,
    hasAfternoonIn: true,
    hasEndOfDayOut: false,
    lateAfterMinutes: 8 * 60 + 15,
    absentDetectionMinutes: 9 * 60,
    currentTime: at("13:05"),
  };
  assert.equal(
    calculateAttendanceStatus({ ...base, morningInTime: undefined }),
    AttendanceStatus.PRESENT,
  );
  assert.equal(
    calculateMobileAttendanceStatus({ ...base, morningInTime: null }),
    AttendanceStatus.PRESENT,
  );
});

test("Daily status calculators: no check-in at all past cutoff -> ABSENT", () => {
  const base = {
    hasMorningIn: false,
    hasLunchOut: false,
    hasAfternoonIn: false,
    hasEndOfDayOut: false,
    lateAfterMinutes: 8 * 60 + 15,
    absentDetectionMinutes: 9 * 60,
    currentTime: at("10:00"),
  };
  assert.equal(
    calculateAttendanceStatus({ ...base, morningInTime: undefined }),
    AttendanceStatus.ABSENT,
  );
  assert.equal(
    calculateMobileAttendanceStatus({ ...base, morningInTime: null }),
    AttendanceStatus.ABSENT,
  );
});

test("MORNING_SHIFT: morning only, afternoon/end-of-day NOT_ELIGIBLE, no auto checkout", () => {
  const r = evaluateAttendance(
    {
      morningCheckIn: at("08:00"),
      lunchCheckOut: null,
      afternoonCheckIn: null,
      endOfDayCheckOut: null,
    },
    at("20:30"),
    { workSchedule: "MORNING_SHIFT", absentDetectionMinutes: 9 * 60 },
  );
  assert.equal(r.morningStatus, "PRESENT");
  assert.equal(r.lunchStatus, "MISSED");
  assert.equal(r.afternoonStatus, "NOT_ELIGIBLE");
  assert.equal(r.endOfDayStatus, "NOT_ELIGIBLE");
  assert.equal(r.endOfDayEligible, false);
  assert.equal(r.shouldAutoCheckout, false);
  assert.equal(r.dailyStatus, "PRESENT");
});

test("MORNING_SHIFT: no morning check-in -> ABSENT, no afternoon absence", () => {
  const r = evaluateAttendance(
    {
      morningCheckIn: null,
      lunchCheckOut: null,
      afternoonCheckIn: null,
      endOfDayCheckOut: null,
    },
    at("12:30"),
    { workSchedule: "MORNING_SHIFT", absentDetectionMinutes: 9 * 60 },
  );
  assert.equal(r.morningStatus, "ABSENT");
  assert.equal(r.lunchStatus, "NOT_ELIGIBLE");
  assert.equal(r.afternoonStatus, "NOT_ELIGIBLE");
  assert.equal(r.endOfDayStatus, "NOT_ELIGIBLE");
  assert.equal(r.dailyStatus, "ABSENT");
});

test("Daily status calculators: MORNING_SHIFT uses morning scan and skips afternoon", () => {
  const base = {
    hasMorningIn: true,
    morningInTime: at("08:00"),
    hasLunchOut: false,
    hasAfternoonIn: false,
    hasEndOfDayOut: false,
    lateAfterMinutes: 8 * 60 + 15,
    absentDetectionMinutes: 9 * 60,
    currentTime: at("17:30"),
    workSchedule: "MORNING_SHIFT" as const,
  };
  assert.equal(calculateAttendanceStatus(base), AttendanceStatus.PRESENT);
  assert.equal(calculateMobileAttendanceStatus(base), AttendanceStatus.PRESENT);
});
