// Unit tests for the weighted late/early session score.
// Run with: node --require ts-node/register/transpile-only --test <this file>
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeLateEarlyDays } from "./attendanceData";

test("on-time day => 0", () => {
  assert.equal(
    computeLateEarlyDays([{ morningIn: "08:00", lunchOut: "12:00", afternoonIn: "13:00", endOut: "17:00" }]),
    0,
  );
});

test("boundaries are not late/early (08:15, 12:00, 13:15, 17:00)", () => {
  assert.equal(
    computeLateEarlyDays([{ morningIn: "08:15", lunchOut: "12:00", afternoonIn: "13:15", endOut: "17:00" }]),
    0,
  );
});

test("morning late only => 0.5", () => {
  assert.equal(
    computeLateEarlyDays([{ morningIn: "08:20", lunchOut: "12:00", afternoonIn: "13:00", endOut: "17:00" }]),
    0.5,
  );
});

test("afternoon late only => 0.5", () => {
  assert.equal(
    computeLateEarlyDays([{ morningIn: "08:00", lunchOut: "12:00", afternoonIn: "13:20", endOut: "17:00" }]),
    0.5,
  );
});

test("morning late + afternoon late => 1", () => {
  assert.equal(
    computeLateEarlyDays([{ morningIn: "08:20", lunchOut: "12:00", afternoonIn: "13:20", endOut: "17:00" }]),
    1,
  );
});

test("morning early (lunchOut before 12:00) => 0.5", () => {
  assert.equal(computeLateEarlyDays([{ morningIn: "08:00", lunchOut: "11:30" }]), 0.5);
});

test("afternoon early (endOut before 17:00) => 0.5", () => {
  assert.equal(computeLateEarlyDays([{ afternoonIn: "13:00", endOut: "16:00" }]), 0.5);
});

test("morning late + afternoon early => 1", () => {
  assert.equal(
    computeLateEarlyDays([{ morningIn: "08:20", lunchOut: "12:00", afternoonIn: "13:00", endOut: "16:00" }]),
    1,
  );
});

test("multiple days sum", () => {
  const records = [
    { morningIn: "08:20", lunchOut: "12:00", afternoonIn: "13:00", endOut: "17:00" }, // 0.5
    { morningIn: "08:00", lunchOut: "12:00", afternoonIn: "13:20", endOut: "17:00" }, // 0.5
    { morningIn: "08:00", lunchOut: "12:00", afternoonIn: "13:00", endOut: "17:00" }, // 0
  ];
  assert.equal(computeLateEarlyDays(records), 1);
});