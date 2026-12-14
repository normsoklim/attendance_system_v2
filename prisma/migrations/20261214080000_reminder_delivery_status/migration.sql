-- Three-channel reminder delivery ledger.
--
-- Before this migration a reminder row was only written AFTER a successful
-- send, so a failed delivery left no trace and could never be retried. The
-- ledger now records every attempt, per channel, with an explicit status so
-- the cron can retry only the channel that failed.

-- 1. Delivery lifecycle enum ------------------------------------------------

CREATE TYPE "ReminderStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'SENT',
  'DELIVERED',
  'FAILED',
  'SKIPPED'
);

-- 2. Delivery columns on the ledger ----------------------------------------
-- Default PENDING: a row is created before the send is attempted, so a
-- crashed run leaves a visible record instead of silently losing the job.

ALTER TABLE "AttendanceReminderLog"
  ADD COLUMN "status"       "ReminderStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "sentAt"       TIMESTAMP(3),
  ADD COLUMN "deliveredAt"  TIMESTAMP(3),
  ADD COLUMN "errorMessage" TEXT,
  ADD COLUMN "attemptCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- 3. Backfill existing rows ------------------------------------------------
-- Rows written before this migration only exist when the send succeeded, so
-- they are SENT with one attempt recorded at their creation time.

UPDATE "AttendanceReminderLog"
SET
  "status"       = 'SENT'::"ReminderStatus",
  "sentAt"       = "createdAt",
  "attemptCount" = 1,
  "updatedAt"    = "createdAt";

-- 4. Indexes ---------------------------------------------------------------
-- [workDate, eventType]  – the cron's "who still needs a nudge today" query
-- [userId, workDate]     – per-employee history / admin troubleshooting
-- [status]               – retry sweep for FAILED rows

CREATE INDEX "AttendanceReminderLog_workDate_eventType_idx"
  ON "AttendanceReminderLog" ("workDate", "eventType");

CREATE INDEX "AttendanceReminderLog_userId_workDate_idx"
  ON "AttendanceReminderLog" ("userId", "workDate");

CREATE INDEX "AttendanceReminderLog_status_idx"
  ON "AttendanceReminderLog" ("status");

-- 5. Per-employee email channel preference --------------------------------
-- Telegram and Teams already have their own flags. All three default to ON;
-- a channel is only used when it is enabled AND reachable (an email address
-- exists, a Telegram chat is linked, a Teams conversation is linked).

ALTER TABLE "User"
  ADD COLUMN "emailRemindersEnabled" BOOLEAN NOT NULL DEFAULT true;
