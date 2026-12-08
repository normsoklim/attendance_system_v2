-- Add pending approval flag for self-registered users.
-- New self-registered accounts start with pendingApproval = true and cannot
-- log in until an administrator approves them. A Telegram alert is sent on
-- registration so an admin can review and approve/reject the account.
ALTER TABLE "User" ADD COLUMN "pendingApproval" BOOLEAN NOT NULL DEFAULT false;
