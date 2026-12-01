-- Speed up initial attendance snapshots and common dashboard lookups.
CREATE INDEX IF NOT EXISTS "Attendance_createdAt_idx" ON "Attendance"("createdAt");
CREATE INDEX IF NOT EXISTS "Attendance_userId_createdAt_idx" ON "Attendance"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "LeaveRequest_createdAt_idx" ON "LeaveRequest"("createdAt");
CREATE INDEX IF NOT EXISTS "LeaveRequest_userId_createdAt_idx" ON "LeaveRequest"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "LeaveRequest_status_createdAt_idx" ON "LeaveRequest"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "AttendanceCorrection_createdAt_idx" ON "AttendanceCorrection"("createdAt");
CREATE INDEX IF NOT EXISTS "AttendanceCorrection_status_createdAt_idx" ON "AttendanceCorrection"("status", "createdAt");
