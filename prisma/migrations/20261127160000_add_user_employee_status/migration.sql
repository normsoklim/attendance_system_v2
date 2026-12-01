-- Add employment lifecycle tracking to the existing "User" table.
-- Safe to run on a populated database: the enum and columns are additive and
-- every existing row is backfilled with the 'active' default.

-- 1. Enum type ------------------------------------------------------------
CREATE TYPE "employee_status" AS ENUM (
  'active',
  'on_leave',
  'suspended',
  'resigned',
  'terminated',
  'retired'
);

-- 2. Columns --------------------------------------------------------------
ALTER TABLE "User"
  ADD COLUMN "status" "employee_status" NOT NULL DEFAULT 'active',
  ADD COLUMN "statusUpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN "stoppedDate" DATE;

COMMENT ON COLUMN "User"."status" IS
  'Employment lifecycle: active | on_leave | suspended | resigned | terminated | retired';
COMMENT ON COLUMN "User"."statusUpdatedAt" IS
  'Timestamp of the last status change (maintained by trg_user_status_updated_at).';
COMMENT ON COLUMN "User"."stoppedDate" IS
  'Date the employment permanently stopped; set for resigned / terminated / retired.';

-- 3. Trigger: keep statusUpdatedAt in sync with status changes -------------
CREATE OR REPLACE FUNCTION set_user_status_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    NEW."statusUpdatedAt" := NOW();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_user_status_updated_at
BEFORE UPDATE OF "status" ON "User"
FOR EACH ROW
EXECUTE FUNCTION set_user_status_updated_at();

-- 4. Helpful index for the common "currently working" lookup --------------
CREATE INDEX IF NOT EXISTS "User_status_idx" ON "User" ("status");