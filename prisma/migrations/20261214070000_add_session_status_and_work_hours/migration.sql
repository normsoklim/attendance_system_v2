-- Independent per-session attendance statuses + 8-hour working requirement.
--
-- Each of the four daily sessions (morning, lunch, afternoon, evening) is
-- evaluated from its OWN scan timestamps only, so a missed morning session can
-- never overwrite a valid afternoon record. The calculation fields make the
-- 8-hour requirement queryable without recomputing from the timestamps.

-- 1. New enums -------------------------------------------------------------

CREATE TYPE "AttendanceSessionStatus" AS ENUM (
  'PRESENT',
  'ABSENT',
  'PENDING',
  'MISSED',
  'NOT_ELIGIBLE',
  'COMPLETED',
  'AUTO_CHECKOUT_REQUIRED'
);

CREATE TYPE "CheckoutSource" AS ENUM (
  'MANUAL',
  'AUTO'
);

-- 2. Per-session status columns -------------------------------------------
-- Default PENDING: a freshly created record has not been evaluated yet.

ALTER TABLE "Attendance"
  ADD COLUMN "morningStatus"   "AttendanceSessionStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "lunchStatus"     "AttendanceSessionStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "afternoonStatus" "AttendanceSessionStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "eveningStatus"   "AttendanceSessionStatus" NOT NULL DEFAULT 'PENDING';

-- 3. Working-hour calculation columns -------------------------------------

ALTER TABLE "Attendance"
  ADD COLUMN "totalWorkedMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "shortHoursMinutes"  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "isWorkdayComplete"  BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "checkoutSource"     "CheckoutSource" NOT NULL DEFAULT 'MANUAL';

-- 4. Index for "who has not completed their 8 hours" reports ---------------

CREATE INDEX "Attendance_isWorkdayComplete_idx"
  ON "Attendance" ("isWorkdayComplete");

-- 5. Backfill existing rows ------------------------------------------------
-- Derive the session statuses from the timestamps that already exist, so
-- historical records are immediately consistent with the new columns.

UPDATE "Attendance"
SET
  "morningStatus" = CASE
    WHEN "morningIn" IS NOT NULL THEN 'PRESENT'::"AttendanceSessionStatus"
    ELSE 'ABSENT'::"AttendanceSessionStatus"
  END,
  "lunchStatus" = CASE
    WHEN "morningIn" IS NULL THEN 'NOT_ELIGIBLE'::"AttendanceSessionStatus"
    WHEN "lunchOut" IS NOT NULL THEN 'PRESENT'::"AttendanceSessionStatus"
    ELSE 'MISSED'::"AttendanceSessionStatus"
  END,
  "afternoonStatus" = CASE
    WHEN "afternoonIn" IS NOT NULL THEN 'PRESENT'::"AttendanceSessionStatus"
    ELSE 'ABSENT'::"AttendanceSessionStatus"
  END,
  "eveningStatus" = CASE
    WHEN "afternoonIn" IS NULL THEN 'NOT_ELIGIBLE'::"AttendanceSessionStatus"
    WHEN "endOut" IS NOT NULL THEN 'COMPLETED'::"AttendanceSessionStatus"
    ELSE 'AUTO_CHECKOUT_REQUIRED'::"AttendanceSessionStatus"
  END;

-- 6. Backfill the working-hour calculation --------------------------------
-- totalWorkedMinutes = (lunchOut - morningIn) + (endOut - afternoonIn),
-- each session clamped at zero so a bad sequence can never go negative.
-- A missing lunch check-out is treated as 12:00 (the auto-checkout rule).

UPDATE "Attendance"
SET
  "totalWorkedMinutes" = GREATEST(
    0,
    COALESCE(
      EXTRACT(EPOCH FROM (
        COALESCE("lunchOut", date_trunc('day', "workDate") + INTERVAL '12 hours')
        - "morningIn"
      )) / 60,
      0
    )
  )::INTEGER
  +
  GREATEST(
    0,
    COALESCE(
      EXTRACT(EPOCH FROM ("endOut" - "afternoonIn")) / 60,
      0
    )
  )::INTEGER
WHERE "morningIn" IS NOT NULL OR "afternoonIn" IS NOT NULL;

UPDATE "Attendance"
SET
  "shortHoursMinutes" = GREATEST(0, 480 - "totalWorkedMinutes"),
  "isWorkdayComplete" = "totalWorkedMinutes" >= 480;

-- 7. Mark existing automatic check-outs -----------------------------------
-- Any end-of-day event recorded with method AUTO was produced by the
-- automatic job, so its checkout source is AUTO.

UPDATE "Attendance" a
SET "checkoutSource" = 'AUTO'::"CheckoutSource"
WHERE EXISTS (
  SELECT 1
  FROM "AttendanceEvent" e
  WHERE e."attendanceId" = a."id"
    AND e."eventType" = 'END_OF_DAY_OUT'
    AND e."method" = 'AUTO'
);
