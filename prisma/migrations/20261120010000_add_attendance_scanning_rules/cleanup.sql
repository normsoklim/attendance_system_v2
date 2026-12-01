-- Cleanup script for partially applied migration
-- Drop tables in reverse order of dependencies
DROP TABLE IF EXISTS "AttendanceAuditLog" CASCADE;
DROP TABLE IF EXISTS "AttendanceEvent" CASCADE;
DROP TABLE IF EXISTS "AttendanceToken" CASCADE;
DROP TABLE IF EXISTS "CompanySchedule" CASCADE;

-- Drop indexes on Attendance that were created
DROP INDEX IF EXISTS "Attendance_workDate_idx";
DROP INDEX IF EXISTS "Attendance_userId_workDate_key";

-- Drop columns from Attendance
ALTER TABLE "Attendance" DROP COLUMN IF EXISTS "workDate";
ALTER TABLE "Attendance" DROP COLUMN IF EXISTS "updatedAt";

-- Drop enum types
DROP TYPE IF EXISTS "AttendanceEventType" CASCADE;

-- Note: We cannot remove enum values from AttendanceStatus, but that's OK
-- The extra values won't cause issues
