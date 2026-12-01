-- Additive migration: creates the InternReportFile table only.
-- Depends on 20261126110000_add_intern_reports (InternReport).

-- CreateTable
CREATE TABLE "InternReportFile" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InternReportFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InternReportFile_reportId_idx" ON "InternReportFile"("reportId");

-- AddForeignKey
ALTER TABLE "InternReportFile" ADD CONSTRAINT "InternReportFile_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "InternReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
