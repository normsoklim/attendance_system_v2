-- CreateEnum
CREATE TYPE "FaceProfileStatus" AS ENUM ('PENDING', 'ACTIVE', 'REVOKED');

-- AlterEnum
ALTER TYPE "AttendanceMethod" ADD VALUE 'FACE';

-- CreateTable
CREATE TABLE "FaceProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "encryptedTemplate" TEXT,
    "encryptionVersion" TEXT,
    "modelVersion" TEXT,
    "status" "FaceProfileStatus" NOT NULL DEFAULT 'PENDING',
    "consentAt" TIMESTAMP(3),
    "enrolledAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FaceProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FaceProfile_userId_key" ON "FaceProfile"("userId");

-- CreateIndex
CREATE INDEX "FaceProfile_status_idx" ON "FaceProfile"("status");

-- AddForeignKey
ALTER TABLE "FaceProfile" ADD CONSTRAINT "FaceProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;