-- Add a return-time column for half-day attendance-correction requests.
-- Stores the time of day the employee returns to work, e.g. "13:30".
ALTER TABLE "AttendanceCorrection" ADD COLUMN "returnTime" TEXT;