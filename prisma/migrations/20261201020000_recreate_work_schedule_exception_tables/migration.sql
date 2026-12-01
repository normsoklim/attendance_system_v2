-- Repair migration: recreate AttendanceException and WorkScheduleRequest tables.
--
-- The original migration 20261121130000_add_work_schedule_and_exceptions was
-- recorded as applied but its two CREATE TABLE statements never took effect
-- (the enum types and column additions did apply). This migration recreates the
-- missing tables idempotently so the schema matches the Prisma schema.

CREATE TABLE IF NOT EXISTS "AttendanceException" (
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

CREATE INDEX IF NOT EXISTS "AttendanceException_userId_workDate_idx" ON "AttendanceException"("userId", "workDate");
CREATE INDEX IF NOT EXISTS "AttendanceException_status_workDate_idx" ON "AttendanceException"("status", "workDate");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'AttendanceException_userId_fkey'
    ) THEN
        ALTER TABLE "AttendanceException"
            ADD CONSTRAINT "AttendanceException_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "WorkScheduleRequest" (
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

CREATE UNIQUE INDEX IF NOT EXISTS "WorkScheduleRequest_userId_workDate_key" ON "WorkScheduleRequest"("userId", "workDate");
CREATE INDEX IF NOT EXISTS "WorkScheduleRequest_status_workDate_idx" ON "WorkScheduleRequest"("status", "workDate");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'WorkScheduleRequest_userId_fkey'
    ) THEN
        ALTER TABLE "WorkScheduleRequest"
            ADD CONSTRAINT "WorkScheduleRequest_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;