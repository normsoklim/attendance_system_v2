"use client";

import { useSession } from "@/app/lib/session-context";
import { useRouter } from "next/navigation";
import AttendanceHistoryPage from "@/features/attendance-history/components/attendanceHistoryPage";

export default function AttendanceHistoryRoutePage() {
  const { currentUser, snapshot, snapshotScope, refresh } = useSession();
  const router = useRouter();

  if (!snapshot || !currentUser) return null;

  return (
    <AttendanceHistoryPage
      snapshot={snapshot}
      snapshotScope={snapshotScope}
      currentUser={currentUser}
      onRequestCorrection={() => router.push("/dashboard/attendance-corrections")}
      onRefresh={refresh}
    />
  );
}
