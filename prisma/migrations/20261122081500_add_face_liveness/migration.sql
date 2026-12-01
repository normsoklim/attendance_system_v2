-- Phase 4 — Face liveness detection & anti-spoofing.

-- CreateEnum
CREATE TYPE "FaceLivenessSessionStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'PASSED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "FaceVerificationOutcome" AS ENUM ('VERIFIED', 'LIVENESS_FAILED', 'RECOGNITION_FAILED', 'NOT_ENROLLED', 'SESSION_INVALID', 'CAMERA_ERROR');

-- CreateTable
CREATE TABLE "FaceLivenessSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "challenges" TEXT NOT NULL,
    "currentChallengeIndex" INTEGER NOT NULL DEFAULT 0,
    "results" JSONB,
    "status" "FaceLivenessSessionStatus" NOT NULL DEFAULT 'PENDING',
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "passedAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FaceLivenessSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceVerificationLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "outcome" "FaceVerificationOutcome" NOT NULL,
    "reason" TEXT,
    "method" "AttendanceMethod" NOT NULL DEFAULT 'FACE',
    "sessionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FaceVerificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FaceLivenessSession_sessionId_key" ON "FaceLivenessSession"("sessionId");

-- CreateIndex
CREATE INDEX "FaceLivenessSession_userId_status_idx" ON "FaceLivenessSession"("userId", "status");

-- CreateIndex
CREATE INDEX "FaceLivenessSession_expiresAt_idx" ON "FaceLivenessSession"("expiresAt");

-- CreateIndex
CREATE INDEX "FaceVerificationLog_userId_createdAt_idx" ON "FaceVerificationLog"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "FaceVerificationLog_outcome_createdAt_idx" ON "FaceVerificationLog"("outcome", "createdAt");

-- AddForeignKey
ALTER TABLE "FaceLivenessSession" ADD CONSTRAINT "FaceLivenessSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceVerificationLog" ADD CONSTRAINT "FaceVerificationLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;