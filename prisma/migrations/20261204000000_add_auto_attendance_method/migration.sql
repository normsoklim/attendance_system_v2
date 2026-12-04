-- Add AUTO to the AttendanceMethod enum.
-- Used by the end-of-day auto check-out job to mark an attendance event that was
-- recorded automatically because the employee forgot to check out.
ALTER TYPE "AttendanceMethod" ADD VALUE IF NOT EXISTS 'AUTO';