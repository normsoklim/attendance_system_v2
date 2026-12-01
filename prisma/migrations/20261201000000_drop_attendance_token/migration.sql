-- Drop the AttendanceToken table and the AttendanceEvent.qrTokenId column.
--
-- The attendance station now uses exactly TWO permanent QR codes (check-in and
-- check-out) whose tokens are fixed constants validated in application code.
-- No per-scan token rows are stored anymore, so the table is no longer needed.

-- Dropping the column also drops its foreign key (AttendanceEvent_qrTokenId_fkey).
ALTER TABLE "AttendanceEvent" DROP COLUMN IF EXISTS "qrTokenId";

-- Drop the now-unused token table (its indexes/constraints go with it).
DROP TABLE IF EXISTS "AttendanceToken";