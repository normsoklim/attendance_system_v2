"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Sidebar from "@/components/layout/sidebar";
import BossLateAlertWatcher from "@/features/notifications/components/BossLateAlertWatcher";
import { useSession } from "@/app/lib/session-context";
import type { PageType, SessionUser } from "@/shared/types";
import { FULL_SNAPSHOT_PAGES } from "@/shared/types";
import { canAccessPage, isPrivilegedRole } from "@/shared/navigation";
import Topbar from "@/components/layout/topbar";
import GlobalLoading from "@/components/layout/global-loading";
import { useLanguage } from "@/app/lib/language-context";

const ROUTE_TO_PAGE: Record<string, PageType> = {
  dashboard: "dashboard",
  activities: "activity",
  attendance: "attendance",
  "face-enrollment": "face-enrollment",
  "attendance-corrections": "attendance-correction",
  "attendance-history": "attendance-history",
  permissions: "permissions",
  profile: "profile",
  reports: "report",
  "report-backup": "report-backup",
  schedules: "schedule",
  staff: "staff",
  departments: "departments",
  calendar: "calendar",
  "reset-password": "reset-password",
  "my-permission": "my-permission",
  "user-management": "user-management",
};

const PAGE_TO_ROUTE: Record<PageType, string> = {
  dashboard: "dashboard",
  activity: "activities",
  attendance: "attendance",
  "face-enrollment": "face-enrollment",
  "attendance-correction": "attendance-corrections",
  "attendance-history": "attendance-history",
  permissions: "permissions",
  profile: "profile",
  report: "reports",
  "report-backup": "report-backup",
  schedule: "schedules",
  staff: "staff",
  departments: "departments",
  calendar: "calendar",
  "reset-password": "reset-password",
  "my-permission": "my-permission",
  "user-management": "user-management",
};

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { t } = useLanguage();
  const {
    currentUser,
    snapshot,
    snapshotScope,
    logout,
    refresh,
    loading,
    loadError,
    setLoading,
    sessionInitialized,
  } = useSession();

  // Tracks the previous currentUser so we only react to the null -> user
  // transition (i.e. a fresh login or session restore from storage).
  const prevUser = useRef<SessionUser | null>(null);

  // Client-side auth redirect: if no session after hydration, go to login
  // Only redirect once the session has been initialized (read from localStorage)
  // so a page refresh doesn't kick the user out of their current route.
  useEffect(() => {
    if (typeof window !== "undefined" && sessionInitialized && !currentUser) {
      router.replace(`/login?callbackUrl=${encodeURIComponent(pathname)}`);
    }
  }, [currentUser, sessionInitialized, pathname, router]);

  // Mobile drawer state (the desktop rail is always visible).
  // Persisted in localStorage so the open/closed state survives a refresh.
  const [mobileOpen, setMobileOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem("ann-sidebar-open") === "true";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem("ann-sidebar-open", String(mobileOpen));
    } catch {
      // Ignore storage errors (e.g. private mode quota exceeded)
    }
  }, [mobileOpen]);

  // Track whether the initial data load has completed, so the global
  // loading overlay only shows on the very first page load and not on
  // subsequent navigations between already-visited pages.
  const hasInitialLoaded = useRef(false);

  // Derive the active page directly from the URL.
  const currentPage = useMemo<PageType>(() => {
    const segments = pathname.split("/").filter(Boolean);
    const pageSegment = segments[1] || "dashboard";

    return ROUTE_TO_PAGE[pageSegment] || "dashboard";
  }, [pathname]);

  // Access control: redirect to fallback if user cannot access current page
  const needsPageRedirect = !!currentUser && !canAccessPage(currentPage, currentUser?.role);
  const fallbackPage: PageType = isPrivilegedRole(currentUser?.role) ? "dashboard" : "attendance";

  useEffect(() => {
    if (!needsPageRedirect) return;
    const timer = setTimeout(() => {
      router.replace(`/dashboard/${PAGE_TO_ROUTE[fallbackPage]}`);
    }, 0);
    return () => clearTimeout(timer);
  }, [needsPageRedirect, fallbackPage, router]);

  // Alert counts computed from snapshot + currentUser
  const sidebarAlertCounts = useMemo(() => {
    if (!snapshot || !currentUser) return {};
    const ownStaffId = currentUser.staffId || "";
    const pendingPermissions = snapshot.permissions.filter((request) => request.status === "pending");
    const pendingCorrections = (snapshot.corrections || []).filter((request) => request.status === "pending");

    if (isPrivilegedRole(currentUser.role)) {
      return {
        permissions: pendingPermissions.length,
        "attendance-correction": pendingCorrections.length,
        "my-permission": currentUser.role === "hr"
          ? pendingPermissions.filter((request) => request.staffId === ownStaffId).length
          : 0,
      };
    }

    return {
      permissions: pendingPermissions.filter((request) => request.staffId === ownStaffId).length,
      "attendance-correction": pendingCorrections.filter((request) => request.staffId === ownStaffId).length,
    };
  }, [snapshot, currentUser]);

  // Periodic refresh
  useEffect(() => {
    const timer = window.setInterval(() => {
      refresh().catch(() => {});
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  // Full snapshot refresh when navigating to pages that need it — but only when
  // the snapshot is not already "full". A full snapshot contains every record
  // (the periodic silent refresh keeps it fresh), so refetching the large
  // payload on every navigation only flashes the global loader and slows the app.
  useEffect(() => {
    if (currentUser && FULL_SNAPSHOT_PAGES.includes(currentPage)) {
      if (snapshotScope === "full") {
        hasInitialLoaded.current = true;
        return;
      }
      refresh({ scope: "full", showLoader: true }).finally(() => {
        hasInitialLoaded.current = true;
      }).catch(() => {
        hasInitialLoaded.current = true;
      });
    }
  }, [currentPage, currentUser, refresh, snapshotScope]);

  // Load snapshot when user is logged in but snapshot hasn't been loaded yet
  // (e.g. first login where the login response did not include a snapshot).
  // Without this, the dashboard page stays blank because DashboardPage guards
  // on !snapshot and returns null.
  //
  // A ref guard ensures only ONE full refresh is started for the initial load.
  // Without it this effect can fire more than once for the same login (React
  // StrictMode double-invokes effects in dev, and `refresh` gets a new identity
  // when `snapshotScope` flips "startup" -> "full"), and each extra run toggles
  // the shared `loading` flag — making the data loader flash on/off/on, i.e.
  // "loading twice". The guard resets on logout so a later re-login still loads.
  const initialSnapshotLoadStarted = useRef(false);
  useEffect(() => {
    if (!currentUser) {
      initialSnapshotLoadStarted.current = false;
      return;
    }
    if (snapshot || initialSnapshotLoadStarted.current) return;
    initialSnapshotLoadStarted.current = true;
    refresh({ scope: "full", showLoader: true })
      .finally(() => {
        hasInitialLoaded.current = true;
      })
      .catch(() => {
        hasInitialLoaded.current = true;
      });
  }, [currentUser, snapshot, refresh]);

  // Session keep-alive on focus/click
  useEffect(() => {
    if (!currentUser) return;
    const refreshSession = () => {
      // session-context already handles this
    };
    window.addEventListener("focus", refreshSession);
    window.addEventListener("click", refreshSession);
    return () => {
      window.removeEventListener("focus", refreshSession);
      window.removeEventListener("click", refreshSession);
    };
  }, [currentUser]);

  // When a user just logged in (currentUser transitions from null to a
  // value), dismiss the login loading overlay and mark the initial load as
  // done so the dashboard content renders after the global loading overlay.
  useEffect(() => {
    const wasNull = prevUser.current === null;
    prevUser.current = currentUser;
    if (wasNull && currentUser !== null) {
      hasInitialLoaded.current = true;
      setLoading(false);
    }
  }, [currentUser, setLoading]);


  function onNavigate(page: PageType, options?: { search?: string }) {
    if (page === currentPage && !options?.search) return;
    const route = page === "dashboard" ? "" : PAGE_TO_ROUTE[page];
    const query = options?.search ? `?search=${encodeURIComponent(options.search)}` : "";
    router.push(route ? `/dashboard/${route}${query}` : `/dashboard${query}`);
    if (currentUser && FULL_SNAPSHOT_PAGES.includes(page) && snapshotScope !== "full") {
      refresh({ scope: "full", showLoader: true }).catch(() => {});
    }
  }

  // Error screen only when there is nothing to show. If a snapshot already
  // exists, a failed (background or loader) refresh keeps the current page and
  // its data on screen instead of replacing the whole app with an error.
  if (loadError && !snapshot) {
    return (
      <main className="system-loader-shell">
        <p className="system-loader-title">{t("shell.paused")}</p>
        <p className="system-loader-sub">{loadError}</p>
        <button className="btn" type="button" onClick={() => refresh({ showLoader: true })}>
          {t("shell.retry")}
        </button>
      </main>
    );
  }

  // Show a SINGLE full-screen loader until BOTH the session and its data
  // snapshot are ready. Previously the global "loading session" overlay was
  // shown first (currentUser === null) and was then followed by a second
  // "loading data" overlay inside the main panel — so after login the system
  // appeared to load twice. Collapsing them into one overlay fixes that.
  if (currentUser === null || !snapshot) {
    return (
      <main className="system-loader-shell" style={{ background: "#ffffff" }}>
        <GlobalLoading
          loading={true}
          message={currentUser === null ? t("shell.loadingSession") : t("shell.loadingData")}
        />
      </main>
    );
  }

  return (
    <div className={`app-shell ${mobileOpen ? "sidebar-open" : ""}`}>
      <BossLateAlertWatcher
        isBoss={currentUser.role === "boss" || currentUser.role === "super_admin"}
      />

      <Topbar
        onMenuClick={() => setMobileOpen((prev) => !prev)}
        sidebarOpen={mobileOpen}
        onNavigate={onNavigate}
        currentUser={currentUser}
        snapshot={snapshot}
        onLogout={logout}
      />

      <Sidebar
        currentPage={currentPage}
        onNavigate={onNavigate}
        currentUser={currentUser}
        onLogout={logout}
        alertCounts={sidebarAlertCounts}
        snapshot={snapshot}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      />

      <main className={`main-panel ${mobileOpen ? "sidebar-open" : ""}`} aria-busy={loading}>
        {children}
      </main>

      {/* Full-screen global loader for refreshes started after the initial load
          (e.g. fetching the full snapshot for the yearly history report).
          Rendered as an overlay — not an early return — so the page underneath
          stays mounted and keeps its state (mode, filters, scroll) while the
          large fetch runs, and interaction is blocked until it finishes. */}
      {loading && (
        <div className="global-loading-overlay">
          <GlobalLoading loading={true} message={t("shell.loadingData")} />
        </div>
      )}
    </div>
  );
}
