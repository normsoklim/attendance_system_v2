"use client";

import Sidebar from "./sidebar";
import type { PageType, SessionUser, AttendanceSnapshot } from "@/shared/types";
import { useState } from "react";

type DashboardShellProps = {
  currentPage: PageType;
  onNavigate: (page: PageType) => void;
  currentUser: SessionUser;
  onLogout: () => void;
  alertCounts?: Partial<Record<PageType, number>>;
  snapshot?: AttendanceSnapshot | null;
  children: React.ReactNode;
};

export default function DashboardShell({
  currentPage,
  onNavigate,
  currentUser,
  onLogout,
  alertCounts,
  snapshot,
  children,
}: DashboardShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className={`app-shell ${mobileOpen ? "sidebar-open" : ""}`}>
      <Sidebar
        currentPage={currentPage}
        onNavigate={onNavigate}
        currentUser={currentUser}
        onLogout={onLogout}
        alertCounts={alertCounts}
        snapshot={snapshot}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      />

      <main className={`main-panel ${mobileOpen ? "sidebar-open" : ""}`}>{children}</main>
    </div>
  );
}
