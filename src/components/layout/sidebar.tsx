"use client";

import {
  Activity,
  BarChart3,
  Building2,
  Calendar,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  DatabaseBackup,
  FilePenLine,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  ScanFace,
  Send,
  UserCircle,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import type { PageType, SessionUser, AttendanceSnapshot, UserRole } from "@/shared/types";
import { getRoleLabel } from "@/app/lib/rbac";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import { ThemeToggleButton } from "@/components/layout/theme-toggle";
import { LanguageToggleButton } from "@/components/layout/language-toggle";
import LogoutDialog from "@/components/common/LogoutDialog";
import { FACE_FEATURES_ENABLED } from "@/config/features";

export type TabAlertCounts = Partial<Record<PageType, number>>;

const PHNOM_PENH_TIMEZONE = "Asia/Phnom_Penh";

const navItems = [
  { id: "dashboard", labelKey: "nav.dashboard", icon: LayoutDashboard, group: "Workspace", bossOnly: false, hiddenRoles: ["staff", "intern", "not_yet_role"] },
  { id: "activity", labelKey: "nav.activity", icon: Activity, group: "Workspace", bossOnly: false, hiddenRoles: ["staff", "intern", "not_yet_role"] },
  { id: "attendance", labelKey: "nav.attendance", icon: ClipboardCheck, group: "Workspace", bossOnly: false },
  { id: "face-enrollment", labelKey: "nav.faceEnrollment", icon: ScanFace, group: "Workspace", bossOnly: false },
  { id: "attendance-history", labelKey: "nav.attendanceHistory", icon: CalendarDays, group: "Workspace", bossOnly: false },
  { id: "attendance-correction", labelKey: "nav.attendanceCorrection", icon: FilePenLine, group: "Workspace", bossOnly: false, hiddenRoles: ["boss", "hr"] },
  { id: "report-backup", labelKey: "nav.reportBackup", icon: DatabaseBackup, group: "Workspace", bossOnly: false, hiddenRoles: ["admin", "boss", "hr"] },
  { id: "permissions", labelKey: "nav.permissions", icon: FilePenLine, group: "Workspace", bossOnly: false },
  { id: "staff", labelKey: "nav.staff", icon: Users, group: "Management", bossOnly: false, hiddenRoles: ["staff", "intern", "not_yet_role"] },
  { id: "departments", labelKey: "nav.departments", icon: Building2, group: "Management", bossOnly: false, allowedRoles: ["super_admin", "admin", "hr"] },
  { id: "user-management", labelKey: "nav.userManagement", icon: UserPlus, group: "Management", bossOnly: false, hiddenRoles: ["staff", "intern", "not_yet_role", "hr"] },
  { id: "schedule", labelKey: "nav.schedule", icon: CalendarDays, group: "Management", bossOnly: false },
  { id: "calendar", labelKey: "nav.calendar", icon: Calendar, group: "Management", bossOnly: false },
  { id: "profile", labelKey: "nav.profile", icon: UserCircle, group: "Account", bossOnly: false },
] as const;

const navGroups = [
  { key: "Workspace", labelKey: "nav.group.Workspace" },
  { key: "Management", labelKey: "nav.group.Management" },
  { key: "Account", labelKey: "nav.group.Account" },
] as const;

function phnomPenhClock() {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: PHNOM_PENH_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date());
}

function phnomPenhToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: PHNOM_PENH_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function phnomPenhDateLabel() {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: PHNOM_PENH_TIMEZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date());
}

export default function Sidebar({
  currentPage,
  onNavigate,
  currentUser,
  onLogout,
  alertCounts = {},
  snapshot,
  mobileOpen: externalMobileOpen,
  setMobileOpen: externalSetMobileOpen,
}: {
  currentPage: PageType;
  onNavigate: (page: PageType) => void;
  currentUser: SessionUser;
  onLogout: () => void;
  alertCounts?: TabAlertCounts;
  snapshot?: AttendanceSnapshot | null;
  mobileOpen?: boolean;
  setMobileOpen?: (open: boolean) => void;
}) {
  const [internalMobileOpen, setInternalMobileOpen] = useState(false);
  const mobileOpen = externalMobileOpen ?? internalMobileOpen;
  const setMobileOpen = externalSetMobileOpen ?? setInternalMobileOpen;
  const [clock, setClock] = useState("--:--:--");
  const [showLogoutDialog, setShowLogoutDialog] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [fetchedTotalStaff, setFetchedTotalStaff] = useState<number | null>(null);

  const isPrivileged = currentUser.role === "boss" || currentUser.role === "hr" || currentUser.role === "admin" || currentUser.role === "super_admin";
  const homePage: PageType = isPrivileged ? "dashboard" : "attendance";
  const visibleNavItems = navItems.filter((item) => {
    // Face enrollment is hidden by default (not in use yet) — kept in navItems,
    // just filtered out here. Set NEXT_PUBLIC_FACE_FEATURES_ENABLED=true to show it.
    if (item.id === "face-enrollment" && !FACE_FEATURES_ENABLED) return false;
    if ("hiddenRoles" in item && item.hiddenRoles && (item.hiddenRoles as readonly UserRole[]).includes(currentUser.role)) return false;
    if ("allowedRoles" in item && item.allowedRoles) return (item.allowedRoles as readonly UserRole[]).includes(currentUser.role);
    if ("superAdminOnly" in item && item.superAdminOnly) return currentUser.role === "super_admin";
    if ("hrOnly" in item && item.hrOnly) return currentUser.role === "hr";
    return isPrivileged || !item.bossOnly;
  });
  const roleLabel = getRoleLabel(currentUser.role);
  const { t } = useLanguage();

  const liveStats = useMemo(() => {
    const today = phnomPenhToday();
    const presentIds = new Set<string>();
    (snapshot?.records || []).forEach((record) => {
      // morningIn is the current field; checkIn is the legacy alias.
      if (record.date === today && (record.morningIn || record.checkIn)) {
        presentIds.add(record.staffId);
      }
    });
    const pendingPermissions = (snapshot?.permissions || []).filter((request) => request.status === "pending").length;
    const pendingCorrections = (snapshot?.corrections || []).filter((request) => request.status === "pending").length;

    return {
      totalStaff: fetchedTotalStaff ?? (snapshot?.staff.length || 0),
      present: presentIds.size,
      pending: pendingPermissions + pendingCorrections,
    };
  }, [snapshot, fetchedTotalStaff]);

  useEffect(() => {
    const tick = () => setClock(phnomPenhClock());
    const initialTick = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(initialTick);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileOpen(false);
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  useEffect(() => {
    let cancelled = false;

    async function fetchStaffCount() {
      try {
        const res = await fetch("/api/v1/staff", { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load staff count");
        const data = await res.json();
        if (cancelled) return;
        setFetchedTotalStaff(typeof data.total === "number" ? data.total : (data.staff as any[]).length);
      } catch (err) {
        console.error("[sidebar] fetch staff count failed:", err);
      }
    }

    // Fetch immediately, then keep the live meta in sync with the rest of the
    // snapshot (which the dashboard layout refreshes every 30s).
    fetchStaffCount();
    const timer = window.setInterval(fetchStaffCount, 30_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  function handleNavigate(page: PageType) {
    onNavigate(page);
    // On mobile devices only, auto-close the sidebar drawer after picking a
    // feature. The mobile drawer breakpoint is max-width: 1024px (see globals.css).
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 1024px)").matches) {
      setMobileOpen(false);
    }
  }

  function openHome() {
    handleNavigate(homePage);
  }

  return (
    <>
      <header className="mobile-topbar">
        <button type="button" className="mobile-topbar-brand" onClick={openHome} aria-label={t("sidebar.goHome")} title={t("sidebar.goHome")}>
          <Image
            src="/Law_Firm_Logo.png"
            alt="ANN & Associates"
            width={160}
            height={33}
            style={{ height: "auto", maxHeight: "32px", width: "auto", maxWidth: "160px", objectFit: "contain" }}
            priority
          />
        </button>
        <div className="mobile-topbar-actions">
          <span className="mobile-live-pill">
            <span className="live-dot" />
            {t("sidebar.live")}
          </span>
          <ThemeToggleButton />
          <LanguageToggleButton />
          <button
            type="button"
            className="mobile-menu-button"
            onClick={() => setMobileOpen(true)}
            aria-label={t("sidebar.openMenu")}
            aria-expanded={mobileOpen}
          >
            <Menu size={22} />
          </button>
        </div>
      </header>

      {mobileOpen && (
        <button
          type="button"
          className="app-sidebar-backdrop"
          onClick={() => setMobileOpen(false)}
          aria-label={t("sidebar.closeMenu")}
        />
      )}

      <aside id="app-sidebar" className={`app-sidebar ${mobileOpen ? "open" : ""}`} aria-label="Main navigation">
        <div className="app-sidebar-head">
          <button type="button" className="app-sidebar-brand" onClick={openHome} aria-label={t("sidebar.goHome")} title={t("sidebar.goHome")}>
            <Image
              src="/Law_Firm_Logo.png"
              alt="ANN & Associates"
              width={170}
              height={35}
              style={{ height: "auto", maxHeight: "36px", width: "auto", maxWidth: "170px", objectFit: "contain" }}
              priority
            />
          </button>
          <div className="app-sidebar-head-actions">
            <button
              type="button"
              className="app-sidebar-close"
              onClick={() => setMobileOpen(false)}
              aria-label={t("sidebar.closeMenu")}
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="app-sidebar-scroll">
          <section className="sidebar-live" aria-label="Real-time attendance status">
            <div className="sidebar-live-top">
              <span className="live-dot" />
              <span>{t("sidebar.liveAttendance")}</span>
              <span className="sidebar-live-date">{phnomPenhDateLabel()}</span>
            </div>
            <p className="sidebar-live-time">{clock}</p>
            <div className="sidebar-live-meta">
              <div>
                <strong>
                  {liveStats.present}/{liveStats.totalStaff}
                </strong>
                <span>{t("sidebar.onSite")}</span>
              </div>
              {isPrivileged && (
                <div>
                  <strong>{liveStats.pending}</strong>
                  <span>{t("sidebar.pending")}</span>
                </div>
              )}
            </div>
          </section>

          {navGroups.map((group) => {
            const items = visibleNavItems.filter((item) => item.group === group.key);
            if (items.length === 0) return null;

            return (
              <nav className="sidebar-nav" key={group.key} aria-label={`${t(group.labelKey)} navigation`}>
                <p className="sidebar-nav-heading">{t(group.labelKey)}</p>
                {items.map(({ id, labelKey, icon: Icon }) => {
                  const count = alertCounts[id];
                  const isActive = currentPage === id;
                  return (
                    <button
                      type="button"
                      key={id}
                      className={`sidebar-nav-item ${isActive ? "active" : ""}`}
                      onClick={() => handleNavigate(id)}
                      aria-current={isActive ? "page" : undefined}
                    >
                      <span className="sidebar-nav-icon">
                        <Icon size={17} />
                      </span>
                      <span className="sidebar-nav-label">{t(labelKey)}</span>
                      {count !== undefined && count > 0 && (
                        <span className="sidebar-nav-badge">{count > 99 ? "99+" : count}</span>
                      )}
                    </button>
                  );
                })}
              </nav>
            );
          })}
        </div>

        <footer className="app-sidebar-foot">
          <div className="sidebar-system-status">
            <span className="live-dot" />
            <div className="sidebar-system-copy">
              <strong>{t("sidebar.systemOnline")}</strong>
              <span>{t("sidebar.autoRefresh")}</span>
            </div>
          </div>
          <button type="button" className="sidebar-logout" onClick={() => setShowLogoutDialog(true)}>
            <LogOut size={16} />
            <span>{t("sidebar.signOut")}</span>
          </button>
        </footer>

        <LogoutDialog
          open={showLogoutDialog}
          onCancel={() => setShowLogoutDialog(false)}
          onConfirm={() => {
            setSigningOut(true);
            setShowLogoutDialog(false);
            onLogout();
          }}
          signingOut={signingOut}
        />
      </aside>
    </>
  );
}
