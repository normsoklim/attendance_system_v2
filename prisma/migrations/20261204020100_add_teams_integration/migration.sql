-- AlterTable: Microsoft Teams bot connection fields on User
ALTER TABLE "User" ADD COLUMN "teamsConversationId" TEXT;
ALTER TABLE "User" ADD COLUMN "teamsServiceUrl" TEXT;
ALTER TABLE "User" ADD COLUMN "teamsUserId" TEXT;
ALTER TABLE "User" ADD COLUMN "teamsTenantId" TEXT;
ALTER TABLE "User" ADD COLUMN "teamsLinkedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "teamsReviewNeeded" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "teamsRemindersEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "TeamsLinkToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "used" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamsLinkToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeamsLinkToken_token_key" ON "TeamsLinkToken"("token");

-- CreateIndex
CREATE INDEX "TeamsLinkToken_userId_idx" ON "TeamsLinkToken"("userId");

-- CreateIndex
CREATE INDEX "TeamsLinkToken_token_idx" ON "TeamsLinkToken"("token");

-- CreateIndex
CREATE INDEX "TeamsLinkToken_expiresAt_idx" ON "TeamsLinkToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "TeamsLinkToken" ADD CONSTRAINT "TeamsLinkToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
