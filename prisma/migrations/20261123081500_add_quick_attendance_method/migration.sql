-- Record the self-service "Quick Check-In / Check-Out" button as its own
-- attendance method instead of mislabelling it as a QR scan.
--
-- The quick button records an AttendanceEvent with no QR token, no GPS fix and
-- no face match, so QR was simply the enum default. Adding QUICK lets reports
-- distinguish a deliberate one-tap action from an actual office QR scan.

-- AlterEnum
ALTER TYPE "AttendanceMethod" ADD VALUE IF NOT EXISTS 'QUICK';