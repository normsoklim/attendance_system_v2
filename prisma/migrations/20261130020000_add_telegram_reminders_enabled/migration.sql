-- AlterTable: master switch for Telegram reminders on User
ALTER TABLE "User" ADD COLUMN "telegramRemindersEnabled" BOOLEAN NOT NULL DEFAULT true;