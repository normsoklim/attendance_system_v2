ALTER TABLE "Profile"
  ADD COLUMN IF NOT EXISTS "employeeType" TEXT DEFAULT 'regular';
