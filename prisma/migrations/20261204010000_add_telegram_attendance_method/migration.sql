-- Add TELEGRAM to the AttendanceMethod enum.
-- Used when an employee records attendance by tapping the inline
-- "Check in" / "Check out" button on their Telegram attendance reminder
-- (no GPS fix, no QR scan).
ALTER TYPE "AttendanceMethod" ADD VALUE IF NOT EXISTS 'TELEGRAM';