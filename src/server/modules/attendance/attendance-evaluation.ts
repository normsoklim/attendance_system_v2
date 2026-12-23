// src/server/modules/attendance/attendance-evaluation.ts
// Independent per-session attendance decision logic.
//
// Core principle: each of the four sessions (Morning, Lunch, Afternoon,
// End-of-Day) is evaluated from its OWN scan timestamps only. A missing scan
// in one session must never mark another session ABSENT, fabricate a scan for
// another session, or overwrite a valid scan:
//
//   Rule 1  No morning check-in  -> Morning ABSENT (after 12:00), Lunch
//           NOT_ELIGIBLE, and NO automatic lunch check-out is created.
//   Rule 2  Lunch is only eligible with a morning check-in. A missed lunch
//           check-out never changes the afternoon status.
//   Rule 3  An afternoon check-in makes the OVERALL daily status PRESENT even
//           when the morning was ABSENT. The morning session stays ABSENT and
//           no morning check-in is fabricated.
//   Rule 4  No afternoon check-in -> End-of-Day NOT_ELIGIBLE and NO automatic
//           end-of-day check-out is ever generated.
//   Rule 5  Forgotten end-of-day check-out stays PENDING from 17:00 until
//           20:00. A manual check-out before 20:00 keeps its real time; at
//           >= 20:00 an AUTO check-out is generated stamped 17:00 (only when
//           a valid afternoon check-in exists).
//
// All decisions use Asia/Phnom_Penh wall-clock time (never the server's local
// timezone). Session statuses are DERIVED from the stored per-session
// timestamps (Attendance.morningIn/lunchOut/afternoonIn/endOut and the
// AttendanceEvent rows), so they can never drift from the scans themselves.
// The check-out source is stored on the event row (AttendanceEvent.method:
// AUTO for the automatic check-out, QR/GPS/FACE/QUICK/TELEGRAM otherwise).

import {
  getPhnomPenhDateString,
  getPhnomPenhMinutes,
} from "./utils/phnomPenhTime";

/** The four scans of a working day, each independent of the others. */
export interface AttendanceSessionInput {
  morningCheckIn: Date | null;
  lunchCheckOut: Date | null;
  afternoonCheckIn: Date | null;
  endOfDayCheckOut: Date | null;
}

/** Same shape using the Prisma `Attendance` column names. */
export interface AttendanceRecordInput {
  morningIn: Date | null;
  lunchOut: Date | null;
  afternoonIn: Date | null;
  endOut: Date | null;
}

export type SessionStatus =
  | "PRESENT"
  | "ABSENT"
  | "PENDING"
  | "MISSED"
  | "NOT_ELIGIBLE"
  | "COMPLETED"
  | "AUTO_CHECKOUT_REQUIRED";

export type DailyStatus = "PRESENT" | "LATE" | "ABSENT" | "PENDING";

export interface EvaluateAttendanceOptions {
  /** Minutes since midnight (Phnom Penh) when the morning session closes. Default 12:00. */
  morningCloseMinutes?: number;
  /**
   * Minutes when the lunch window closes. Default 13:00 — the fixed end of the
   * 12:00–13:00 lunch break. This is intentionally independent of the
   * configurable afternoon check-in time (13:30), which only affects lateness.
   */
  lunchCloseMinutes?: number;
  /** Minutes when the afternoon session closes. Default 17:00. */
  afternoonCloseMinutes?: number;
  /** Minutes at which a forgotten check-out becomes AUTO. Default 20:00 (Rule 5). */
  autoCheckoutAtMinutes?: number;
  /** Minutes stamped on the AUTO check-out record. Default 17:00. */
  autoCheckoutTimeMinutes?: number;
  /**
   * Minutes at/after which a day with NO check-in at all is ABSENT.
   * Defaults to the afternoon close (17:00) per spec; the status calculators
   * pass the company absent-detection time (e.g. 09:00) to preserve the
   * existing provisional-ABSENT behaviour of the 09:00 cron.
   */
  absentDetectionMinutes?: number;
  /** Morning check-in after this many minutes counts as LATE for the daily status. */
  lateAfterMinutes?: number;
  /**
   * AFTERNOON_SHIFT employees have no morning/lunch sessions at all.
   * MORNING_SHIFT employees (half-day morning) have no afternoon/end-of-day
   * sessions at all.
   */
  workSchedule?: string;
  /** Work date the AUTO check-out belongs to. Defaults to `now`'s Phnom Penh date. */
  workDate?: Date;
}

export interface AttendanceEvaluation {
  morningStatus: SessionStatus;
  lunchStatus: SessionStatus;
  afternoonStatus: SessionStatus;
  endOfDayStatus: SessionStatus;
  /** Overall daily status, independent of any single session status. */
  dailyStatus: DailyStatus;
  /** True when the morning check-in exists but was after the late threshold. */
  isMorningLate: boolean;
  /** Lunch check-out is only eligible with a morning check-in (Rule 2). */
  lunchEligible: boolean;
  /** End-of-day check-out is only eligible with an afternoon check-in (Rule 4). */
  endOfDayEligible: boolean;
  /** Rule 5: afternoon check-in exists, no check-out yet, and it is >= 20:00. */
  shouldAutoCheckout: boolean;
  /** 17:00 on the work date when `shouldAutoCheckout`, else null. */
  autoCheckoutTime: Date | null;
  /** Checkout source to store for an automatic check-out. */
  autoCheckoutSource: "AUTO";
}

export const DEFAULT_MORNING_CLOSE_MINUTES = 12 * 60;
export const DEFAULT_LUNCH_CLOSE_MINUTES = 13 * 60;
export const DEFAULT_AFTERNOON_CLOSE_MINUTES = 17 * 60;
export const DEFAULT_AUTO_CHECKOUT_AT_MINUTES = 20 * 60;
export const DEFAULT_AUTO_CHECKOUT_TIME_MINUTES = 17 * 60;

function minutesToTimeString(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Evaluate one day's attendance session-by-session.
 *
 * Pure function: no DB access, no scan creation. Callers (scan services,
 * absent-detection cron, auto-checkout cron) use the result to decide what —
 * if anything — may be persisted, and must never persist a scan for a
 * NOT_ELIGIBLE session.
 */
export function evaluateAttendance(
  session: AttendanceSessionInput,
  now: Date = new Date(),
  options: EvaluateAttendanceOptions = {},
): AttendanceEvaluation {
  const { morningCheckIn, lunchCheckOut, afternoonCheckIn, endOfDayCheckOut } =
    session;

  const morningClose = options.morningCloseMinutes ?? DEFAULT_MORNING_CLOSE_MINUTES;
  const lunchClose = options.lunchCloseMinutes ?? DEFAULT_LUNCH_CLOSE_MINUTES;
  const afternoonClose =
    options.afternoonCloseMinutes ?? DEFAULT_AFTERNOON_CLOSE_MINUTES;
  const autoCheckoutAt =
    options.autoCheckoutAtMinutes ?? DEFAULT_AUTO_CHECKOUT_AT_MINUTES;
  const autoCheckoutTimeMinutes =
    options.autoCheckoutTimeMinutes ?? DEFAULT_AUTO_CHECKOUT_TIME_MINUTES;
  const absentDetection = options.absentDetectionMinutes ?? afternoonClose;
  const afternoonShift = options.workSchedule === "AFTERNOON_SHIFT";
  const morningShift = options.workSchedule === "MORNING_SHIFT";

  const nowMinutes = getPhnomPenhMinutes(now);

  const isMorningLate =
    !!morningCheckIn &&
    options.lateAfterMinutes !== undefined &&
    getPhnomPenhMinutes(morningCheckIn) > options.lateAfterMinutes;

  // Morning (Rule 1): PRESENT with a scan; ABSENT only once the morning
  // session has closed; PENDING while it is still open.
  const morningStatus: SessionStatus = afternoonShift
    ? morningCheckIn
      ? "PRESENT"
      : "NOT_ELIGIBLE"
    : morningCheckIn
      ? "PRESENT"
      : nowMinutes >= morningClose
        ? "ABSENT"
        : "PENDING";

  // Lunch (Rule 2): NOT_ELIGIBLE without a morning check-in — a missing
  // morning scan must never fabricate (or require) a lunch check-out.
  //
  // A recorded lunch check-out always wins over eligibility: an early lunch
  // check-out (with a reason) may legitimately exist without a morning scan,
  // and the session must then read PRESENT rather than NOT_ELIGIBLE.
  const lunchEligible = afternoonShift ? false : !!morningCheckIn;
  const lunchStatus: SessionStatus = lunchCheckOut
    ? "PRESENT"
    : !lunchEligible
      ? "NOT_ELIGIBLE"
      : nowMinutes >= lunchClose
        ? "MISSED"
        : "PENDING";

  // Afternoon (Rule 3): evaluated purely on its own scan, regardless of what
  // happened in the morning or at lunch. A MORNING_SHIFT (half-day morning)
  // employee is not expected in the afternoon at all.
  const afternoonStatus: SessionStatus = afternoonCheckIn
    ? "PRESENT"
    : morningShift
      ? "NOT_ELIGIBLE"
      : nowMinutes >= afternoonClose
        ? "ABSENT"
        : "PENDING";

  // End of day (Rules 4 & 5): NOT_ELIGIBLE without an afternoon check-in;
  // PENDING between 17:00 and 20:00; AUTO_CHECKOUT_REQUIRED from 20:00.
  //
  // As with lunch, a recorded end-of-day check-out always wins: an early
  // end-of-day check-out (with a reason) may exist without an afternoon scan,
  // and the session must then read COMPLETED rather than NOT_ELIGIBLE.
  // `shouldAutoCheckout` below still requires the afternoon check-in, so the
  // automatic job is unaffected. A morning-only half-day is never eligible for
  // an auto check-out.
  const endOfDayEligible = morningShift ? false : !!afternoonCheckIn;
  const endOfDayStatus: SessionStatus = endOfDayCheckOut
    ? "COMPLETED"
    : !endOfDayEligible
      ? "NOT_ELIGIBLE"
      : nowMinutes >= autoCheckoutAt
        ? "AUTO_CHECKOUT_REQUIRED"
        : "PENDING";

  // Overall daily status (Rule 3): any valid check-in (morning OR afternoon)
  // makes the day PRESENT — a morning ABSENT never overrides a valid
  // afternoon PRESENT. LATE only when a morning check-in exists and was late.
  const dailyStatus: DailyStatus =
    morningCheckIn || afternoonCheckIn
      ? isMorningLate
        ? "LATE"
        : "PRESENT"
      : nowMinutes >= absentDetection
        ? "ABSENT"
        : "PENDING";

  const shouldAutoCheckout =
    endOfDayEligible && !endOfDayCheckOut && nowMinutes >= autoCheckoutAt;

  const autoCheckoutTime = shouldAutoCheckout
    ? new Date(
        `${getPhnomPenhDateString(options.workDate ?? now)}T${minutesToTimeString(autoCheckoutTimeMinutes)}:00+07:00`,
      )
    : null;

  return {
    morningStatus,
    lunchStatus,
    afternoonStatus,
    endOfDayStatus,
    dailyStatus,
    isMorningLate,
    lunchEligible,
    endOfDayEligible,
    shouldAutoCheckout,
    autoCheckoutTime,
    autoCheckoutSource: "AUTO",
  };
}

/** Convenience wrapper for a Prisma `Attendance` record's timestamp columns. */
export function evaluateAttendanceRecord(
  record: AttendanceRecordInput,
  now: Date = new Date(),
  options: EvaluateAttendanceOptions = {},
): AttendanceEvaluation {
  return evaluateAttendance(
    {
      morningCheckIn: record.morningIn,
      lunchCheckOut: record.lunchOut,
      afternoonCheckIn: record.afternoonIn,
      endOfDayCheckOut: record.endOut,
    },
    now,
    options,
  );
}
