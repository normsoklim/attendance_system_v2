-- Add lunch-out and afternoon-in requested times to attendance corrections
ALTER TABLE "AttendanceCorrection" ADD COLUMN "requestedLunchOut" TIMESTAMP(3);
ALTER TABLE "AttendanceCorrection" ADD COLUMN "requestedAfternoonIn" TIMESTAMP(3);