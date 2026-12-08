-- Add EARLY to WorkSchedule enum.
--
-- WorkSchedule.EARLY: a work schedule for employees whose shift starts early
-- (07:00-07:59 check-in window).
--
-- This migration is additive: it only adds a new enum value, existing rows are
-- unaffected.

ALTER TYPE "WorkSchedule" ADD VALUE 'EARLY';

-- Down (manual):
-- PostgreSQL does not support removing enum values directly. To revert, you
-- would need to recreate the type without the EARLY value.
