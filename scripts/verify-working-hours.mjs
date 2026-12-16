#!/usr/bin/env node
// scripts/verify-working-hours.mjs
// Verifies the working-hour requirement against the confirmed business rules.
//
//   W = (L - M) + (E - A)
//   ShortHours = max(0, Required - W)
//
//   Required = 8h for a full day, 4h for a HALF DAY (exactly one complete
//   session, e.g. 08:00-12:00 or 13:00-17:00).
//
// Run with:  node scripts/verify-working-hours.mjs
//
// This is a plain-JS mirror of calculateWorkingHours() in
// src/server/modules/attendance/attendance-calculator.ts, so the arithmetic can
// be checked without a TypeScript build step.

const REQUIRED_WORK_MS = 8 * 60 * 60 * 1000;
const HALF_DAY_WORK_MS = 4 * 60 * 60 * 1000;

function calculateWorkingHours({
  morningCheckIn,
  lunchCheckOut,
  afternoonCheckIn,
  eveningCheckOut,
}) {
  let morningWorkMs = 0;
  let afternoonWorkMs = 0;

  if (morningCheckIn && lunchCheckOut) {
    morningWorkMs = Math.max(0, lunchCheckOut.getTime() - morningCheckIn.getTime());
  }

  if (afternoonCheckIn && eveningCheckOut) {
    afternoonWorkMs = Math.max(0, eveningCheckOut.getTime() - afternoonCheckIn.getTime());
  }

  // Half day: exactly one session has a complete in/out pair and the other
  // session has no scans at all. A session that started but never finished is
  // neither complete nor absent, so it is not a half day.
  const morningSessionComplete = Boolean(morningCheckIn && lunchCheckOut);
  const afternoonSessionComplete = Boolean(afternoonCheckIn && eveningCheckOut);
  const morningSessionStarted = Boolean(morningCheckIn || lunchCheckOut);
  const afternoonSessionStarted = Boolean(afternoonCheckIn || eveningCheckOut);
  const isHalfDay =
    (morningSessionComplete && !afternoonSessionStarted) ||
    (afternoonSessionComplete && !morningSessionStarted);

  const requiredWorkMs = isHalfDay ? HALF_DAY_WORK_MS : REQUIRED_WORK_MS;
  const totalWorkedMs = morningWorkMs + afternoonWorkMs;
  const shortHoursMs = Math.max(0, requiredWorkMs - totalWorkedMs);

  return {
    morningWorkMs,
    afternoonWorkMs,
    totalWorkedMs,
    shortHoursMs,
    isHalfDay,
    requiredWorkMs,
    isComplete: totalWorkedMs >= requiredWorkMs,
  };
}

/** Build a Phnom Penh instant for a given date and "HH:mm". */
function at(dateKey, time) {
  return new Date(`${dateKey}T${time}:00+07:00`);
}

const DAY = "2026-12-14";

const cases = [
  {
    name: "Spec example: late arrival made up (09:00-12:00 + 13:00-18:00)",
    input: {
      morningCheckIn: at(DAY, "09:00"),
      lunchCheckOut: at(DAY, "12:00"),
      afternoonCheckIn: at(DAY, "13:00"),
      eveningCheckOut: at(DAY, "18:00"),
    },
    expect: { totalHours: 8, shortHours: 0, isComplete: true, isHalfDay: false },
  },
  {
    name: "Normal full day (08:00-12:00 + 13:00-17:00)",
    input: {
      morningCheckIn: at(DAY, "08:00"),
      lunchCheckOut: at(DAY, "12:00"),
      afternoonCheckIn: at(DAY, "13:00"),
      eveningCheckOut: at(DAY, "17:00"),
    },
    expect: { totalHours: 8, shortHours: 0, isComplete: true, isHalfDay: false },
  },
  {
    name: "Left early (08:00-12:00 + 13:00-16:00) -> 1h short",
    input: {
      morningCheckIn: at(DAY, "08:00"),
      lunchCheckOut: at(DAY, "12:00"),
      afternoonCheckIn: at(DAY, "13:00"),
      eveningCheckOut: at(DAY, "16:00"),
    },
    expect: { totalHours: 7, shortHours: 1, isComplete: false, isHalfDay: false },
  },
  {
    name: "Auto checkout at 17:00 after a 09:00 start -> 7h, 1h short",
    input: {
      morningCheckIn: at(DAY, "09:00"),
      lunchCheckOut: at(DAY, "12:00"),
      afternoonCheckIn: at(DAY, "13:00"),
      eveningCheckOut: at(DAY, "17:00"),
    },
    expect: { totalHours: 7, shortHours: 1, isComplete: false, isHalfDay: false },
  },
  {
    name: "Half day, afternoon only (13:00-17:00) -> 4h, requirement met",
    input: {
      morningCheckIn: null,
      lunchCheckOut: null,
      afternoonCheckIn: at(DAY, "13:00"),
      eveningCheckOut: at(DAY, "17:00"),
    },
    expect: { totalHours: 4, shortHours: 0, isComplete: true, isHalfDay: true },
  },
  {
    name: "Half day, morning only (08:00-12:00) -> 4h, requirement met",
    input: {
      morningCheckIn: at(DAY, "08:00"),
      lunchCheckOut: at(DAY, "12:00"),
      afternoonCheckIn: null,
      eveningCheckOut: null,
    },
    expect: { totalHours: 4, shortHours: 0, isComplete: true, isHalfDay: true },
  },
  {
    name: "Bad sequence (lunch before morning) clamps at zero",
    input: {
      morningCheckIn: at(DAY, "12:00"),
      lunchCheckOut: at(DAY, "09:00"),
      afternoonCheckIn: at(DAY, "13:00"),
      eveningCheckOut: at(DAY, "17:00"),
    },
    expect: { totalHours: 4, shortHours: 4, isComplete: false, isHalfDay: false },
  },
];

let failures = 0;

for (const testCase of cases) {
  const result = calculateWorkingHours(testCase.input);
  const totalHours = result.totalWorkedMs / (60 * 60 * 1000);
  const shortHours = result.shortHoursMs / (60 * 60 * 1000);

  const ok =
    totalHours === testCase.expect.totalHours &&
    shortHours === testCase.expect.shortHours &&
    result.isComplete === testCase.expect.isComplete &&
    result.isHalfDay === testCase.expect.isHalfDay;

  if (!ok) failures++;

  console.log(
    `${ok ? "PASS" : "FAIL"}  ${testCase.name}\n` +
      `      worked=${totalHours}h short=${shortHours}h complete=${result.isComplete} halfDay=${result.isHalfDay}` +
      (ok
        ? ""
        : `\n      expected worked=${testCase.expect.totalHours}h short=${testCase.expect.shortHours}h complete=${testCase.expect.isComplete} halfDay=${testCase.expect.isHalfDay}`),
  );
}

console.log(
  failures === 0
    ? `\nAll ${cases.length} cases passed.`
    : `\n${failures} of ${cases.length} cases FAILED.`,
);

process.exit(failures === 0 ? 0 : 1);
