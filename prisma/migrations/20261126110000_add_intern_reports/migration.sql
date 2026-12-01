-- Additive migration: creates the InternReport table only.
-- No existing table or column is changed or removed.

-- CreateTable
CREATE TABLE "InternReport" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reportDate" DATE NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'OTHER',
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "blockers" TEXT,
    "nextPlan" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "adminComment" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InternReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InternReport_userId_reportDate_idx" ON "InternReport"("userId", "reportDate");

-- CreateIndex
CREATE INDEX "InternReport_reportDate_idx" ON "InternReport"("reportDate");

-- CreateIndex
CREATE INDEX "InternReport_status_reportDate_idx" ON "InternReport"("status", "reportDate");

-- AddForeignKey
ALTER TABLE "InternReport" ADD CONSTRAINT "InternReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
