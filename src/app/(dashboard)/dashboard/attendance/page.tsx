"use client";

import { Suspense } from "react";
import { useSession } from "@/app/lib/session-context";
import { useSearchParams } from "next/navigation";
import AttendancePage from "@/features/attendance/components/attendancePage";
import "../../attendance.css";

function AttendanceRouteContent() {
  const { currentUser, snapshot, refresh } = useSession();
  const searchParams = useSearchParams();
  const attendanceToken = searchParams.get("attendanceToken") || "";
  // The QR code links use `category` (see buildScanUrl in attendancePage).
  // Accept both `category` and the legacy `attendanceCategory` name.
  const attendanceCategory =
    searchParams.get("category") || searchParams.get("attendanceCategory") || undefined;

  if (!snapshot || !currentUser) return null;

  return (
    <AttendancePage
      snapshot={snapshot}
      onRefresh={refresh}
      currentUser={currentUser}
      attendanceToken={attendanceToken}
      attendanceCategory={attendanceCategory}
    />
  );
}

export default function AttendanceRoutePage() {
  // `useSearchParams` requires a Suspense boundary when the route is
  // statically prerendered, otherwise the production build fails with
  // "useSearchParams() should be wrapped in a suspense boundary".
  // The dashboard layout already renders its own loading state, so the
  // fallback here is intentionally empty.
  return (
    <Suspense fallback={null}>
      <AttendanceRouteContent />
    </Suspense>
  );
}
