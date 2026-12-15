-- Restore the afternoon check-in boundary to 13:00.
--
-- Migration 20261201010000_afternoon_checkin_1230 moved the default (and every
-- active schedule row) to '12:30'. That value was also being used as the
-- LUNCH_OUT -> AFTERNOON_IN boundary, which shrank the lunch check-out window to
-- 12:00-12:30 and made a 12:30-13:00 scan record an AFTERNOON_IN.
--
-- The lunch break is fixed at 12:00-13:00 everywhere else in the system
-- (attendance-calculator.ts AFTERNOON_START, attendance-evaluation.ts
-- DEFAULT_LUNCH_CLOSE_MINUTES, attendanceData.ts afternoonIn normal band), so
-- the schedule default is moved back to 13:00 for consistency.

-- 1. Move the column default back to 13:00.
ALTER TABLE "CompanySchedule"
  ALTER COLUMN "afternoonCheckInTime" SET DEFAULT '13:00';

-- 2. Move any schedule still sitting on the 12:30 default to 13:00.
--    Only the exact legacy default is touched so a deliberately customised
--    afternoon time is preserved.
UPDATE "CompanySchedule"
SET "afternoonCheckInTime" = '13:00'
WHERE "afternoonCheckInTime" = '12:30';
