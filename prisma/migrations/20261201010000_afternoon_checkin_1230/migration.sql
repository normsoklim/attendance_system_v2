-- Afternoon Session: open the afternoon check-in window at 12:30 (was 13:00).
--
-- The Early/Normal/Late classification bands are unchanged:
--   Check In  Early 12:30–12:50 | Normal 12:50–13:10 | Late 13:10–13:30
--   Check Out Early 16:30–16:50 | Normal 16:50–17:10 | Late 17:10–17:30
-- This migration only moves the afternoon check-in start time so the Early band
-- (12:30–12:50) becomes usable.

-- 1. Update the column default for any future CompanySchedule rows.
ALTER TABLE "CompanySchedule"
  ALTER COLUMN "afternoonCheckInTime" SET DEFAULT '12:30';

-- 2. Update the currently active schedule row(s) from the old 13:00 start.
UPDATE "CompanySchedule"
SET "afternoonCheckInTime" = '12:30'
WHERE "isActive" = true
  AND "afternoonCheckInTime" = '13:00';