-- Add Telegram Login support: link a Telegram account id to a user.
-- The Telegram Login Widget authenticates a user by their numeric Telegram id,
-- so we store it (unique) to look the account up on subsequent logins.
ALTER TABLE "User" ADD COLUMN "telegramId" TEXT;

CREATE UNIQUE INDEX "User_telegramId_key" ON "User"("telegramId");