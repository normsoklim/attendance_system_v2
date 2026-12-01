-- Add four-scan attendance fields to Attendance table
ALTER TABLE "Attendance" ADD COLUMN "morningIn" TIMESTAMP(3);
ALTER TABLE "Attendance" ADD COLUMN "lunchOut" TIMESTAMP(3);
ALTER TABLE "Attendance" ADD COLUMN "afternoonIn" TIMESTAMP(3);
ALTER TABLE "Attendance" ADD COLUMN "endOut" TIMESTAMP(3);
