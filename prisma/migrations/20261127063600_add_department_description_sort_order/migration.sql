-- AlterTable
ALTER TABLE "Department" ADD COLUMN "description" TEXT,
ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;