-- Attendance status standardisation.
-- The existing enum already contains every standard status; the only gap is
-- that EARLY means "left early" (early check-out) in this codebase, so it is
-- renamed to EARLY_LEAVE to match the standard vocabulary.
--
-- This migration is additive/safe: it does not touch attendance rows, keys,
-- timestamps or check-in/out columns. Existing rows keep their values because
-- PostgreSQL renames the enum label in place.
--
-- Reversible: run the down block below to restore the previous label.

ALTER TYPE "AttendanceStatus" RENAME VALUE 'EARLY' TO 'EARLY_LEAVE';

-- Down (manual):
-- ALTER TYPE "AttendanceStatus" RENAME VALUE 'EARLY_LEAVE' TO 'EARLY';