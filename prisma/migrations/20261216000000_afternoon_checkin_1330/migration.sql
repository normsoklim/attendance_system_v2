-- Afternoon Session: move the scheduled afternoon check-in from 13:00 to 13:30.
--
-- Only the *scheduled* afternoon check-in time changes. The lunch break stays
-- fixed at 12:00-13:00 everywhere else in the system:
--   - attendance-calculator.ts  AFTERNOON_START = 13:00
--   - attendance-evaluation.ts  DEFAULT_LUNCH_CLOSE_MINUTES = 13:00
--   - attendanceAction.ts       LUNCH_WINDOW_END_MINUTES = 13:00
-- so the LUNCH_OUT -> AFTERNOON_IN scan window boundary is untouched and the
-- 8-hour working-day calculation keeps excluding the 12:00-13:00 break.
--
-- `afternoonCheckInTime` is used for lateness/display purposes only: a scan
-- after 13:30 is Late (and requires a reason), a scan before 13:30 is Early.

-- 1. Move the column default to 13:30.
ALTER TABLE "CompanySchedule"
  ALTER COLUMN "afternoonCheckInTime" SET DEFAULT '13:30';

-- 2. Move every schedule still sitting on the old 13:00 default to 13:30.
--    Only the exact previous default is touched so a deliberately customised
--    afternoon time is preserved.
UPDATE "CompanySchedule"
SET "afternoonCheckInTime" = '13:30'
WHERE "afternoonCheckInTime" = '13:00';
