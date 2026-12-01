"use client";

import { useSession } from "@/app/lib/session-context";
import AttendanceCorrectionPage from "@/features/attendance-corrections/components/attendanceCorrectionPage";

export default function AttendanceCorrectionsRoutePage() {
  const { currentUser, snapshot, refresh } = useSession();

  if (!snapshot || !currentUser) return null;

  return (
    <AttendanceCorrectionPage
      snapshot={snapshot}
      onRefresh={refresh}
      currentUser={currentUser}
    />
  );
}
