// src/server/modules/attendance/session-status.ts
// Maps a per-session evaluation onto the persisted Attendance columns.
//
// The evaluation module (attendance-evaluation.ts) is a pure function that
// decides each session's status from its own scan timestamps. This module is
// the single place that turns that decision into the Prisma payload, so every
// writer (scan service, lunch auto-checkout, evening auto-checkout, correction
// approval) persists the four statuses and the 8-hour calculation the same way.
//
// Why persist instead of always deriving:
//   * Reports and exports can filter on `isWorkdayComplete` / `shortHoursMinutes`
//     without recomputing from four nullable timestamps per row.
//   * A missed morning session can never overwrite a valid afternoon record,
//     because each session has its own column.
//   * The stored values are still derived from the timestamps, so they can be
//     rebuilt at any time (see the backfill in the migration).

import { AttendanceSessionStatus, CheckoutSource } from "@prisma/client";
import {
  calculateWorkingHours,
  type WorkingHoursCalculation,
} from "./attendance-calculator";
import type {
  AttendanceEvaluation,
  SessionStatus,
} from "./attendance-evaluation";

/**
 * The evaluation's session statuses use the same member names as the Prisma
 * enum, so the mapping is a direct switch. Kept explicit so a future
 * divergence is a compile error rather than a silent mismatch.
 */
export function toSessionStatus(status: SessionStatus): AttendanceSessionStatus {
  switch (status) {
    case "PRESENT":
      return AttendanceSessionStatus.PRESENT;
    case "ABSENT":
      return AttendanceSessionStatus.ABSENT;
    case "PENDING":
      return AttendanceSessionStatus.PENDING;
    case "MISSED":
      return AttendanceSessionStatus.MISSED;
    case "NOT_ELIGIBLE":
      return AttendanceSessionStatus.NOT_ELIGIBLE;
    case "COMPLETED":
      return AttendanceSessionStatus.COMPLETED;
    case "AUTO_CHECKOUT_REQUIRED":
      return AttendanceSessionStatus.AUTO_CHECKOUT_REQUIRED;
  }
}

/** The four session statuses, ready to spread into a Prisma update. */
export interface SessionStatusColumns {
  morningStatus: AttendanceSessionStatus;
  lunchStatus: AttendanceSessionStatus;
  afternoonStatus: AttendanceSessionStatus;
  eveningStatus: AttendanceSessionStatus;
}

/** The 8-hour calculation columns, ready to spread into a Prisma update. */
export interface WorkHourColumns {
  totalWorkedMinutes: number;
  shortHoursMinutes: number;
  isWorkdayComplete: boolean;
}

/** Everything derived from the four scan timestamps. */
export interface DerivedAttendanceColumns
  extends SessionStatusColumns,
    WorkHourColumns {
  checkoutSource: CheckoutSource;
  calculation: WorkingHoursCalculation;
}

/** Build the four session-status columns from an evaluation. */
export function buildSessionStatusColumns(
  evaluation: AttendanceEvaluation,
): SessionStatusColumns {
  return {
    morningStatus: toSessionStatus(evaluation.morningStatus),
    lunchStatus: toSessionStatus(evaluation.lunchStatus),
    afternoonStatus: toSessionStatus(evaluation.afternoonStatus),
    eveningStatus: toSessionStatus(evaluation.endOfDayStatus),
  };
}

/** Build the 8-hour calculation columns from the four scan timestamps. */
export function buildWorkHourColumns(scans: {
  morningIn: Date | null;
  lunchOut: Date | null;
  afternoonIn: Date | null;
  endOut: Date | null;
}): WorkHourColumns & { calculation: WorkingHoursCalculation } {
  const calculation = calculateWorkingHours({
    morningCheckIn: scans.morningIn,
    lunchCheckOut: scans.lunchOut,
    afternoonCheckIn: scans.afternoonIn,
    eveningCheckOut: scans.endOut,
  });

  return {
    totalWorkedMinutes: calculation.totalWorkedMinutes,
    shortHoursMinutes: calculation.shortHoursMinutes,
    isWorkdayComplete: calculation.isComplete,
    calculation,
  };
}

/**
 * Build every derived column for an attendance record in one call.
 *
 * `checkoutSource` is MANUAL unless the caller is the automatic job, which
 * passes AUTO. The source is stored on the record (and mirrored on the
 * AttendanceEvent.method) so a 17:00 stamp written at 20:00 is auditable.
 */
export function buildDerivedAttendanceColumns(
  evaluation: AttendanceEvaluation,
  scans: {
    morningIn: Date | null;
    lunchOut: Date | null;
    afternoonIn: Date | null;
    endOut: Date | null;
  },
  checkoutSource: CheckoutSource = CheckoutSource.MANUAL,
): DerivedAttendanceColumns {
  const workHours = buildWorkHourColumns(scans);

  return {
    ...buildSessionStatusColumns(evaluation),
    totalWorkedMinutes: workHours.totalWorkedMinutes,
    shortHoursMinutes: workHours.shortHoursMinutes,
    isWorkdayComplete: workHours.calculation.isComplete,
    checkoutSource,
    calculation: workHours.calculation,
  };
}

/**
 * The derived columns as plain scalars.
 *
 * Deliberately NOT typed as a Prisma input: `AttendanceCreateInput` and
 * `AttendanceUpdateInput` are different (and each is a union with its
 * unchecked variant), so a payload typed as one of them cannot be spread into
 * the other. A plain scalar object is structurally assignable to both, which
 * lets the same helper serve `create`, `update` and `upsert`.
 */
export interface DerivedAttendanceScalars {
  morningStatus: AttendanceSessionStatus;
  lunchStatus: AttendanceSessionStatus;
  afternoonStatus: AttendanceSessionStatus;
  eveningStatus: AttendanceSessionStatus;
  totalWorkedMinutes: number;
  shortHoursMinutes: number;
  isWorkdayComplete: boolean;
  checkoutSource: CheckoutSource;
}

/**
 * Payload for the derived columns.
 *
 * Spread this into any `attendance.create` / `attendance.update` /
 * `attendance.upsert` `data` so the session statuses and the 8-hour
 * calculation are always written together with the timestamps they describe.
 */
export function derivedAttendanceUpdate(
  evaluation: AttendanceEvaluation,
  scans: {
    morningIn: Date | null;
    lunchOut: Date | null;
    afternoonIn: Date | null;
    endOut: Date | null;
  },
  checkoutSource: CheckoutSource = CheckoutSource.MANUAL,
): DerivedAttendanceScalars {
  const derived = buildDerivedAttendanceColumns(
    evaluation,
    scans,
    checkoutSource,
  );

  return {
    morningStatus: derived.morningStatus,
    lunchStatus: derived.lunchStatus,
    afternoonStatus: derived.afternoonStatus,
    eveningStatus: derived.eveningStatus,
    totalWorkedMinutes: derived.totalWorkedMinutes,
    shortHoursMinutes: derived.shortHoursMinutes,
    isWorkdayComplete: derived.isWorkdayComplete,
    checkoutSource: derived.checkoutSource,
  };
}
