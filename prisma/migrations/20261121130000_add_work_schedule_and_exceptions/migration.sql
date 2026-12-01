-- Work schedule + attendance exceptions.
--
-- Separates WHAT an employee did (attendance events) from WHETHER they were
-- expected to work (work schedule). This lets an employee start work in the
-- afternoon without being forced to fabricate a morning check-in, and lets an
-- administrator mark an absence/late arrival/schedule adjustment as approved.

-- How an attendance event was verified.
CREATE TYPE "AttendanceMethod" AS ENUM ('GPS', 'QR');

-- Which daily work schedule an employee is assigned to.
CREATE TYPE "WorkSchedule" AS ENUM ('NORMAL', 'AFTERNOON_SHIFT');

-- Approved attendance exception types.
CREATE TYPE "AttendanceExceptionType" AS ENUM ('ABSENCE', 'LATE_ARRIVAL', 'SCHEDULE_ADJUSTMENT');
CREATE TYPE "AttendanceExceptionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- Daily work schedule on the attendance record (defaults to a normal day).
ALTER TABLE "Attendance"
    ADD COLUMN "workSchedule" "WorkSchedule" NOT NULL DEFAULT 'NORMAL';

-- Verification method on each attendance event (legacy QR scans default to QR).
ALTER TABLE "AttendanceEvent"
    ADD COLUMN "method" "AttendanceMethod" NOT NULL DEFAULT 'QR';

-- Approved attendance exceptions (absence / late arrival / schedule adjustment).
CREATE TABLE "AttendanceException" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workDate" TIMESTAMP(3) NOT NULL,
    "type" "AttendanceExceptionType" NOT NULL,
    "status" "AttendanceExceptionStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceException_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AttendanceException_userId_workDate_idx" ON "AttendanceException"("userId", "workDate");
CREATE INDEX "AttendanceException_status_workDate_idx" ON "AttendanceException"("status", "workDate");

ALTER TABLE "AttendanceException"
    ADD CONSTRAINT "AttendanceException_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Employee request to work an afternoon-only shift for a specific day.
-- An administrator approves or rejects it; once approved the day's effective
-- work schedule becomes AFTERNOON_SHIFT.
CREATE TABLE "WorkScheduleRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workDate" TIMESTAMP(3) NOT NULL,
    "schedule" "WorkSchedule" NOT NULL DEFAULT 'AFTERNOON_SHIFT',
    "status" "CorrectionStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkScheduleRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkScheduleRequest_userId_workDate_key" ON "WorkScheduleRequest"("userId", "workDate");
CREATE INDEX "WorkScheduleRequest_status_workDate_idx" ON "WorkScheduleRequest"("status", "workDate");

ALTER TABLE "WorkScheduleRequest"
    ADD CONSTRAINT "WorkScheduleRequest_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;