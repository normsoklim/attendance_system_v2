-- CreateEnum
CREATE TYPE "ReminderChannel" AS ENUM ('EMAIL', 'TELEGRAM');

-- CreateTable
CREATE TABLE "AttendanceReminderLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workDate" TIMESTAMP(3) NOT NULL,
    "eventType" "AttendanceEventType" NOT NULL,
    "channel" "ReminderChannel" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceReminderLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttendanceReminderLog_workDate_idx" ON "AttendanceReminderLog"("workDate");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceReminderLog_userId_workDate_eventType_channel_key" ON "AttendanceReminderLog"("userId", "workDate", "eventType", "channel");

-- AddForeignKey
ALTER TABLE "AttendanceReminderLog" ADD CONSTRAINT "AttendanceReminderLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;