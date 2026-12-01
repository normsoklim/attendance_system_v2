"use client";

import { Suspense } from "react";
import { useSession } from "@/app/lib/session-context";
import { useSearchParams } from "next/navigation";
import Dashboard from "@/features/dashboard/components/dashboard";
import AttendancePage from "@/features/attendance/components/attendancePage";

import "../dashboard.css";

function DashboardPageContent() {
  const { currentUser, snapshot, refresh } = useSession();
  const searchParams = useSearchParams();
  const attendanceToken = searchParams.get("attendanceToken") || "";

  const isPrivileged =
    currentUser?.role === "boss" ||
    currentUser?.role === "hr" ||
    currentUser?.role === "admin" ||
    currentUser?.role === "super_admin";

  if (!snapshot) return null;

  if (isPrivileged) {
    return <Dashboard snapshot={snapshot} />;
  }

  return (
    <AttendancePage
      snapshot={snapshot}
      onRefresh={refresh}
      currentUser={currentUser}
      attendanceToken={attendanceToken}
    />
  );
}

export default function DashboardPage() {
  // `useSearchParams` requires a Suspense boundary when the route is
  // statically prerendered, otherwise the production build fails with
  // "useSearchParams() should be wrapped in a suspense boundary".
  // The dashboard layout already renders its own loading state, so the
  // fallback here is intentionally empty.
  return (
    <Suspense fallback={null}>
      <DashboardPageContent />
    </Suspense>
  );
}
