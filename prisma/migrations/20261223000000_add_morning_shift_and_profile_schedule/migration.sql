-- Half-day morning shift + default schedule on the staff profile.
--
-- MORNING_SHIFT is the mirror of AFTERNOON_SHIFT: only the morning check-in
-- and lunch check-out are expected (an intern working the morning half-day).
-- Profile.workSchedule stores the employee's default schedule so an intern's
-- half-day setting affects every day's attendance without a per-day request.
-- Idempotent so it is safe to re-run on databases where the enum value or
-- column already exists.

ALTER TYPE "WorkSchedule" ADD VALUE IF NOT EXISTS 'MORNING_SHIFT';

ALTER TABLE "Profile"
  ADD COLUMN IF NOT EXISTS "workSchedule" "WorkSchedule" NOT NULL DEFAULT 'NORMAL';
