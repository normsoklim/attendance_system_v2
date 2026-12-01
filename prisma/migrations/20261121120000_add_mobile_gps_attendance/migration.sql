-- Mobile GPS attendance: office location settings + location verification on events.

-- Location verification status enum
CREATE TYPE "LocationVerificationStatus" AS ENUM ('VERIFIED', 'REJECTED');

-- Office location settings (geofence)
CREATE TABLE "OfficeLocation" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "allowedRadiusMeters" INTEGER NOT NULL DEFAULT 100,
    "maxAccuracyMeters" INTEGER NOT NULL DEFAULT 50,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeLocation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OfficeLocation_isActive_idx" ON "OfficeLocation"("isActive");

-- Location verification data on attendance events (null for legacy QR scans)
ALTER TABLE "AttendanceEvent"
    ADD COLUMN "latitude" DOUBLE PRECISION,
    ADD COLUMN "longitude" DOUBLE PRECISION,
    ADD COLUMN "accuracyMeters" DOUBLE PRECISION,
    ADD COLUMN "distanceMeters" DOUBLE PRECISION,
    ADD COLUMN "locationStatus" "LocationVerificationStatus",
    ADD COLUMN "idempotencyKey" TEXT,
    ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "AttendanceEvent_idempotencyKey_key" ON "AttendanceEvent"("idempotencyKey");

-- Cached total working minutes on the daily attendance record
ALTER TABLE "Attendance"
    ADD COLUMN "totalWorkingMinutes" INTEGER NOT NULL DEFAULT 0;

-- Default office location so mobile attendance works out of the box.
-- Coordinates are the existing OCIC office location; adjust in Super Admin settings.
INSERT INTO "OfficeLocation" ("id", "name", "latitude", "longitude", "allowedRadiusMeters", "maxAccuracyMeters", "isActive", "createdAt", "updatedAt")
VALUES (
    'office-location-default',
    'Main Office',
    11.596238264392172,
    104.92812408842337,
    1000,
    50,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
);