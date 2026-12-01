-- Add attendance scanning rules: CompanySchedule, AttendanceToken, AttendanceEvent, AttendanceAuditLog
-- Add workDate and updatedAt to Attendance table
-- Add new AttendanceStatus values and AttendanceEventType enum

-- Create AttendanceEventType enum
CREATE TYPE "AttendanceEventType" AS ENUM ('MORNING_IN', 'LUNCH_OUT', 'AFTERNOON_IN', 'END_OF_DAY_OUT');

-- Add new columns to Attendance (workDate nullable first for backfill)
ALTER TABLE "Attendance" ADD COLUMN "workDate" TIMESTAMP(3);
ALTER TABLE "Attendance" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW();

-- Add new enum values to AttendanceStatus
ALTER TYPE "AttendanceStatus" ADD VALUE 'INCOMPLETE';
ALTER TYPE "AttendanceStatus" ADD VALUE 'ON_LEAVE';
ALTER TYPE "AttendanceStatus" ADD VALUE 'HOLIDAY';
ALTER TYPE "AttendanceStatus" ADD VALUE 'DAY_OFF';

-- Create CompanySchedule table
CREATE TABLE "CompanySchedule" (
    "id" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "morningCheckInTime" TEXT NOT NULL DEFAULT '08:00',
    "lateAfter" TEXT NOT NULL DEFAULT '08:15',
    "lunchCheckOutTime" TEXT NOT NULL DEFAULT '12:00',
    "afternoonCheckInTime" TEXT NOT NULL DEFAULT '13:00',
    "endOfDayCheckOutTime" TEXT NOT NULL DEFAULT '17:00',
    "absentDetectionTime" TEXT NOT NULL DEFAULT '09:00',
    "workingDays" TEXT NOT NULL DEFAULT '1,2,3,4,5',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Phnom_Penh',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanySchedule_pkey" PRIMARY KEY ("id")
);

-- Create AttendanceToken table
CREATE TABLE "AttendanceToken" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "eventType" "AttendanceEventType" NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceToken_pkey" PRIMARY KEY ("id")
);

-- Create AttendanceEvent table
CREATE TABLE "AttendanceEvent" (
    "id" TEXT NOT NULL,
    "attendanceId" TEXT NOT NULL,
    "eventType" "AttendanceEventType" NOT NULL,
    "scannedAt" TIMESTAMP(3) NOT NULL,
    "qrTokenId" TEXT,

    CONSTRAINT "AttendanceEvent_pkey" PRIMARY KEY ("id")
);

-- Create AttendanceAuditLog table
CREATE TABLE "AttendanceAuditLog" (
    "id" TEXT NOT NULL,
    "attendanceId" TEXT NOT NULL,
    "eventType" "AttendanceEventType",
    "oldValue" TEXT,
    "newValue" TEXT,
    "reason" TEXT NOT NULL,
    "correctedBy" TEXT NOT NULL,
    "correctedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceAuditLog_pkey" PRIMARY KEY ("id")
);

-- Add indexes
-- Note: Attendance_userId_fkey already exists from a previous migration
CREATE INDEX "Attendance_workDate_idx" ON "Attendance"("workDate");

ALTER TABLE "AttendanceToken" ADD CONSTRAINT "AttendanceToken_tokenHash_key" UNIQUE ("tokenHash");
CREATE INDEX "AttendanceToken_expiresAt_idx" ON "AttendanceToken"("expiresAt");
CREATE INDEX "AttendanceToken_eventType_idx" ON "AttendanceToken"("eventType");

ALTER TABLE "AttendanceEvent" ADD CONSTRAINT "AttendanceEvent_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceEvent" ADD CONSTRAINT "AttendanceEvent_qrTokenId_fkey" FOREIGN KEY ("qrTokenId") REFERENCES "AttendanceToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "AttendanceEvent_attendanceId_eventType_key" ON "AttendanceEvent"("attendanceId", "eventType");
CREATE INDEX "AttendanceEvent_attendanceId_idx" ON "AttendanceEvent"("attendanceId");
CREATE INDEX "AttendanceEvent_eventType_idx" ON "AttendanceEvent"("eventType");
CREATE INDEX "AttendanceEvent_scannedAt_idx" ON "AttendanceEvent"("scannedAt");

ALTER TABLE "AttendanceAuditLog" ADD CONSTRAINT "AttendanceAuditLog_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "AttendanceAuditLog_attendanceId_idx" ON "AttendanceAuditLog"("attendanceId");
CREATE INDEX "AttendanceAuditLog_correctedAt_idx" ON "AttendanceAuditLog"("correctedAt");

-- Insert default company schedule (using a deterministic UUID)
INSERT INTO "CompanySchedule" (
    "id", "isActive", "morningCheckInTime", "lateAfter", "lunchCheckOutTime",
    "afternoonCheckInTime", "endOfDayCheckOutTime", "absentDetectionTime",
    "workingDays", "timezone", "createdAt", "updatedAt"
) VALUES (
    '00000000-0000-0000-0000-000000000001', true, '08:00', '08:15', '12:00', '13:00', '17:00', '09:00',
    '1,2,3,4,5', 'Asia/Phnom_Penh', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
);

-- Backfill workDate from createdAt for existing attendance records
UPDATE "Attendance" SET "workDate" = "createdAt" WHERE "workDate" IS NULL;

-- Remove duplicate attendance records for the same user/date (keep the most recent)
DELETE FROM "Attendance" a1 USING "Attendance" a2
WHERE a1."userId" = a2."userId"
  AND a1."workDate" = a2."workDate"
  AND a1."createdAt" < a2."createdAt";

-- Make workDate NOT NULL after backfill and deduplication
ALTER TABLE "Attendance" ALTER COLUMN "workDate" SET NOT NULL;

-- Create unique constraint on (userId, workDate)
CREATE UNIQUE INDEX "Attendance_userId_workDate_key" ON "Attendance"("userId", "workDate");
