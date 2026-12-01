-- Add Google Sign-In support: link a Google account id (sub) to a user.
-- Google Sign-In authenticates a user by their stable Google `sub` claim, so we
-- store it (unique) to look the account up on subsequent logins.
ALTER TABLE "User" ADD COLUMN "googleId" TEXT;

CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");