-- Remove checkIn and checkOut columns from Attendance table
-- These legacy columns are replaced by morningIn, lunchOut, afternoonIn, endOut
ALTER TABLE "Attendance" DROP COLUMN IF EXISTS "checkIn";
ALTER TABLE "Attendance" DROP COLUMN IF EXISTS "checkOut";
