"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BarChart3,
  Building2,
  Calendar,
  CalendarDays,
  ChevronDown,
  ClipboardCheck,
  FilePenLine,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Search,
  Sun,
  User,
  UserCircle,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type { AttendanceSnapshot, PageType, SessionUser, StaffMember } from "@/shared/types";
import { canAccessPage } from "@/shared/navigation";
import NotificationBell from "@/features/notifications/components/NotificationBell";
import LogoutDialog from "@/components/common/LogoutDialog";
import { ThemeToggleButton } from "@/components/layout/theme-toggle";
import { LanguageToggleButton } from "@/components/layout/language-toggle";
import { useTheme } from "@/app/lib/theme-context";
import { useLanguage } from "@/app/lib/language-context";
import { getRoleLabel } from "@/app/lib/rbac";

type NavigateOptions = { search?: string };

type TopbarProps = {
  onMenuClick: () => void;
  sidebarOpen?: boolean;
  onNavigate: (page: PageType, options?: NavigateOptions) => void;
  currentUser: SessionUser;
  snapshot?: AttendanceSnapshot | null;
  onLogout: () => void;
};

const SEARCH_PAGES = [
  {
    page: "dashboard" as PageType,
    label: "Dashboard",
    group: "Workspace",
    icon: LayoutDashboard,
    keywords: ["home", "overview", "summary", "stats"],
  },
  {
    page: "activity" as PageType,
    label: "Activity",
    group: "Workspace",
    icon: Activity,
    keywords: ["log", "events", "timeline"],
  },
  {
    page: "attendance" as PageType,
    label: "Attendance",
    group: "Workspace",
    icon: ClipboardCheck,
    keywords: ["check in", "check out", "qr", "scan"],
  },
  {
    page: "attendance-history" as PageType,
    label: "History",
    group: "Workspace",
    icon: CalendarDays,
    keywords: ["records", "past", "attendance log"],
  },
  {
    page: "attendance-correction" as PageType,
    label: "Correction",
    group: "Workspace",
    icon: FilePenLine,
    keywords: ["fix", "edit", "request"],
  },
  {
    page: "permissions" as PageType,
    label: "Permission",
    group: "Workspace",
    icon: FilePenLine,
    keywords: ["leave", "request", "vacation", "sick"],
  },
  {
    page: "staff" as PageType,
    label: "Staff",
    group: "Management",
    icon: Users,
    keywords: ["employees", "people", "team", "interns"],
  },
  {
    page: "departments" as PageType,
    label: "Departments",
    group: "Management",
    icon: Building2,
    keywords: ["departments", "organization", "teams", "units"],
  },
  {
    page: "user-management" as PageType,
    label: "User Management",
    group: "Management",
    icon: UserPlus,
    keywords: ["users", "accounts", "super admin", "roles"],
  },
  {
    page: "schedule" as PageType,
    label: "Schedule",
    group: "Management",
    icon: CalendarDays,
    keywords: ["shifts", "timetable", "work hours"],
  },
  {
    page: "calendar" as PageType,
    label: "Khmer Calendar",
    group: "Management",
    icon: Calendar,
    keywords: ["holiday", "holidays", "khmer", "date"],
  },
  {
    page: "report" as PageType,
    label: "Reports",
    group: "Workspace",
    icon: BarChart3,
    keywords: ["analytics", "export", "summary"],
  },
  {
    page: "profile" as PageType,
    label: "Profile",
    group: "Account",
    icon: UserCircle,
    keywords: ["account", "me", "personal"],
  },
  {
    page: "reset-password" as PageType,
    label: "Reset Password",
    group: "Account",
    icon: KeyRound,
    keywords: ["security", "password", "credentials"],
  },
];

type SearchResult = {
  key: string;
  kind: "page" | "staff";
  title: string;
  meta: string;
  page: PageType;
  icon?: (typeof SEARCH_PAGES)[number]["icon"];
  staffSearch?: string;
  photoUrl?: string;
  initials?: string;
};

function normalizeSearch(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function matchesSearch(query: string, values: Array<string | undefined | null>) {
  const terms = normalizeSearch(query).split(" ").filter(Boolean);
  if (terms.length === 0) return true;
  return terms.every((term) =>
    values.some((value) => normalizeSearch(String(value ?? "")).includes(term))
  );
}

function getInitials(name: string | undefined | null) {
  if (!name) return "?";
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export default function Topbar({
  onMenuClick,
  sidebarOpen = false,
  onNavigate,
  currentUser,
  snapshot,
  onLogout,
}: TopbarProps) {
  const roleLabel = getRoleLabel(currentUser.role);

  const initials = getInitials(currentUser.name);

  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  const { t } = useLanguage();

  // Detect mobile viewport for adaptive layout
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [showLogoutDialog, setShowLogoutDialog] = useState(false);
  const userRef = useRef<HTMLDivElement>(null);

  function handleLogout() {
    setUserDropdownOpen(false);
    setShowLogoutDialog(true);
  }

  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const searchRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [staffDirectory, setStaffDirectory] = useState<StaffMember[] | null>(null);

  // The snapshot only includes staff/HR users, so load the full directory for search.
  useEffect(() => {
    let cancelled = false;

    async function loadStaffDirectory() {
      try {
        const response = await fetch("/api/v1/staff", { cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled && Array.isArray(data.staff)) {
          setStaffDirectory(data.staff as StaffMember[]);
        }
      } catch {
        // Keep falling back to the snapshot if the directory cannot be loaded.
      }
    }

    loadStaffDirectory();
    return () => {
      cancelled = true;
    };
  }, []);

  const canSearchAllStaff =
    currentUser.role === "boss" || currentUser.role === "hr";
  const canSearchStaff =
    canSearchAllStaff ||
    Boolean(
      currentUser.staffId &&
        (staffDirectory || snapshot?.staff || []).some(
          (staff) => staff.id === currentUser.staffId
        )
    );

  const { pageResults, staffResults, results } = useMemo(() => {
    const term = searchQuery.trim();

    const pageResults: SearchResult[] = SEARCH_PAGES.filter((entry) =>
      canAccessPage(entry.page, currentUser.role)
    )
      .filter((entry) =>
        matchesSearch(term, [entry.label, entry.group, ...entry.keywords])
      )
      .slice(0, 6)
      .map((entry) => ({
        key: `page-${entry.page}`,
        kind: "page",
        title: entry.label,
        meta: `${entry.group} page`,
        page: entry.page,
        icon: entry.icon,
      }));

    const visibleStaff = canSearchAllStaff
      ? staffDirectory || snapshot?.staff || []
      : (staffDirectory || snapshot?.staff || []).filter(
          (staff) => staff.id === currentUser.staffId
        );

    const staffResults: SearchResult[] = term
      ? visibleStaff
          .filter((staff) =>
            matchesSearch(term, [
              staff.name,
              staff.role,
              staff.department,
              staff.email,
              staff.phone,
              staff.cardId,
              staff.employeeType,
            ])
          )
          .slice(0, 5)
          .map((staff) => ({
            key: `staff-${staff.id}`,
            kind: "staff",
            title: staff.name,
            meta: [staff.role, staff.department].filter(Boolean).join(" · "),
            page: "staff",
            staffSearch: staff.name,
            photoUrl: staff.photoUrl,
            initials: getInitials(staff.name),
          }))
      : [];

    return {
      pageResults,
      staffResults,
      results: [...pageResults, ...staffResults],
    };
  }, [
    searchQuery,
    currentUser.role,
    currentUser.staffId,
    canSearchAllStaff,
    staffDirectory,
    snapshot?.staff,
  ]);

  // Close dropdowns when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (userRef.current && !userRef.current.contains(event.target as Node)) {
        setUserDropdownOpen(false);
      }
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Close dropdowns on Escape key
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setUserDropdownOpen(false);
        setSearchOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Focus search with Ctrl/Cmd + K
  useEffect(() => {
    function handleSearchShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
        searchInputRef.current?.focus();
      }
    }
    document.addEventListener("keydown", handleSearchShortcut);
    return () => document.removeEventListener("keydown", handleSearchShortcut);
  }, []);

  // Keep the highlighted result visible in the dropdown
  useEffect(() => {
    if (!searchOpen) return;
    document
      .getElementById(`topbar-search-result-${activeResultIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeResultIndex, searchOpen]);

  function handleSearchResultSelect(result: SearchResult) {
    setSearchOpen(false);
    setSearchQuery("");
    setActiveResultIndex(0);

    if (result.kind === "staff" && result.staffSearch) {
      onNavigate("staff", { search: result.staffSearch });
      return;
    }

    onNavigate(result.page);
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setSearchOpen(false);
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSearchOpen(true);
      if (results.length === 0) return;
      setActiveResultIndex((previous) =>
        previous >= results.length - 1 ? 0 : previous + 1
      );
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSearchOpen(true);
      if (results.length === 0) return;
      setActiveResultIndex((previous) =>
        previous <= 0 ? results.length - 1 : previous - 1
      );
      return;
    }

    if (event.key === "Enter" && searchOpen) {
      const result = results[activeResultIndex];
      if (!result) return;
      event.preventDefault();
      handleSearchResultSelect(result);
    }
  }

  function renderSearchResult(result: SearchResult, index: number) {
    const isActive = index === activeResultIndex;
    const Icon = result.icon;

    return (
      <button
        id={`topbar-search-result-${index}`}
        key={result.key}
        type="button"
        role="option"
        aria-selected={isActive}
        className={`topbar-search-result${isActive ? " active" : ""}`}
        onMouseEnter={() => setActiveResultIndex(index)}
        onClick={() => handleSearchResultSelect(result)}
      >
        {result.kind === "staff" ? (
          result.photoUrl ? (
            <img
              className="topbar-search-result-avatar"
              src={result.photoUrl}
              alt=""
              width={32}
              height={32}
            />
          ) : (
            <span className="topbar-search-result-avatar">
              {result.initials}
            </span>
          )
        ) : (
          <span className="topbar-search-result-icon">
            {Icon && <Icon size={16} />}
          </span>
        )}

        <span className="topbar-search-result-copy">
          <span className="topbar-search-result-title">{result.title}</span>
          <span className="topbar-search-result-meta">{result.meta}</span>
        </span>
      </button>
    );
  }

  return (
    <header className={`topbar${isMobile ? " topbar--mobile" : ""}`}>
      <div className="topbar-left">
        <button
          className="menu-button"
          onClick={onMenuClick}
          aria-label={sidebarOpen ? "Close navigation" : "Open navigation"}
          aria-expanded={sidebarOpen}
          aria-controls="app-sidebar"
          title={sidebarOpen ? "Close sidebar" : "Open sidebar"}
        >
          <Menu size={22} />
        </button>

        {isMobile && (
          /* Compact brand in the (otherwise empty) space next to the menu
             button. Sized/truncated by .topbar-mobile-brand in globals.css
             and hidden on very narrow phones so the action buttons fit. */
          <span className="topbar-mobile-brand" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/Law_Firm_Logo.png" alt="" width={160} height={33} />
          </span>
        )}

        {!isMobile && (
          <div className="topbar-search-wrap" ref={searchRef}>
          <div
            className={`topbar-search${searchOpen ? " topbar-search--open" : ""}${
              searchQuery ? " topbar-search--has-value" : ""
            }`}
            data-state={searchOpen ? "open" : "closed"}
          >
            <div className="topbar-search-lead">
              <Search size={17} className="topbar-search-icon" />
            </div>
            <input
              ref={searchInputRef}
              id="topbar-search-input"
              type="search"
              value={searchQuery}
              placeholder={
                canSearchStaff
                  ? t("topbar.search.pagesOrStaff")
                  : t("topbar.search.pages")
              }
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setActiveResultIndex(0);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={handleSearchKeyDown}
              role="combobox"
              aria-label="Search pages and staff"
              aria-controls="topbar-search-results"
              aria-expanded={searchOpen}
              aria-autocomplete="list"
              aria-activedescendant={
                searchOpen && results[activeResultIndex]
                  ? `topbar-search-result-${activeResultIndex}`
                  : undefined
              }
              autoComplete="off"
              spellCheck={false}
            />
            <div className="topbar-search-trail">
              {searchQuery ? (
                <button
                  type="button"
                  className="topbar-search-clear"
                  onClick={() => {
                    setSearchQuery("");
                    setActiveResultIndex(0);
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  title="Clear search"
                >
                  <X size={12} className="topbar-search-clear-icon" />
                </button>
              ) : (
                <kbd className="topbar-search-shortcut" aria-hidden="true">
                  {typeof navigator !== "undefined" && /Mac/.test(navigator.platform)
                    ? "⌘K"
                    : "Ctrl K"}
                </kbd>
              )}
            </div>
          </div>

          {searchOpen && (
            <div
              className="topbar-search-results"
              id="topbar-search-results"
              role="listbox"
              aria-label="Search results"
            >
              {results.length === 0 ? (
                <div className="topbar-search-empty">
                  <Search size={20} />
                  <p>{t("topbar.search.noResultsFor")} “{searchQuery.trim()}”</p>
                  <span>{t("topbar.search.emptyHint")}</span>
                </div>
              ) : (
                <>
                  {pageResults.length > 0 && (
                    <div
                      className="topbar-search-group"
                      role="group"
                      aria-label="Pages"
                    >
                      <p className="topbar-search-group-label">
                        {searchQuery.trim()
                          ? t("topbar.search.groupPages")
                          : t("topbar.search.quickLinks")}
                      </p>
                      {pageResults.map((result, index) =>
                        renderSearchResult(result, index)
                      )}
                    </div>
                  )}

                  {staffResults.length > 0 && (
                    <div
                      className="topbar-search-group"
                      role="group"
                      aria-label="Staff"
                    >
                      <p className="topbar-search-group-label">{t("topbar.search.groupStaff")}</p>
                      {staffResults.map((result, index) =>
                        renderSearchResult(
                          result,
                          pageResults.length + index
                        )
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        )}
      </div>

      <div className="topbar-right">
        <LanguageToggleButton />
        <ThemeToggleButton />
        {snapshot && (
          <NotificationBell
            snapshot={snapshot}
            currentUser={currentUser}
            onNavigate={onNavigate}
          />
        )}

        <div ref={userRef} className="user-wrapper">
          <div
            className={`topbar-user${userDropdownOpen ? " topbar-user--open" : ""}`}
            onClick={() => setUserDropdownOpen((prev) => !prev)}
            role="button"
            tabIndex={0}
            aria-label={`${currentUser.name} — ${roleLabel}`}
            aria-haspopup="menu"
            aria-expanded={userDropdownOpen}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                setUserDropdownOpen((prev) => !prev);
              }
            }}
          >
            {currentUser.photoUrl ? (
              <img
                className="user-avatar"
                src={currentUser.photoUrl}
                alt={currentUser.name}
                width={32}
                height={32}
              />
            ) : (
              <div className="user-avatar">{initials}</div>
            )}

            {!isMobile && (
              <div className="user-information">
                <strong>{currentUser.name}</strong>
                <span>{roleLabel}</span>
              </div>
            )}

            <ChevronDown size={16} className={`topbar-user-chevron${userDropdownOpen ? " rotated" : ""}`} />
          </div>

          {userDropdownOpen && (
            <div className="user-dropdown">
              {isMobile && (
                <div
                  className="user-dropdown-backdrop"
                  onClick={() => setUserDropdownOpen(false)}
                  aria-hidden="true"
                />
              )}
              <div className={`user-dropdown-sheet${isMobile ? " user-dropdown-sheet--mobile" : ""}`}>
                <div className="user-dropdown-header">
                  <div className="user-dropdown-avatar">
                    {currentUser.photoUrl ? (
                      <img
                        className="user-dropdown-avatar-img"
                        src={currentUser.photoUrl}
                        alt={currentUser.name}
                        width={40}
                        height={40}
                      />
                    ) : (
                      <div className="user-dropdown-avatar-fallback">{initials}</div>
                    )}
                  </div>
                  <div className="user-dropdown-info">
                    <strong className="user-dropdown-name">{currentUser.name}</strong>
                    <span className="user-dropdown-role">{roleLabel}</span>
                  </div>
                </div>
                <div className="user-dropdown-divider" />
                <div className="user-dropdown-menu">
                  <button
                    className="user-dropdown-item"
                    onClick={() => {
                      setUserDropdownOpen(false);
                      onNavigate("profile");
                    }}
                  >
                    <User size={16} />
                    <span>{t("user.viewProfile")}</span>
                  </button>
                  <button
                    className="user-dropdown-item"
                    onClick={toggleTheme}
                  >
                    {isDark ? <Sun size={16} /> : <Moon size={16} />}
                    <span>{isDark ? t("user.lightMode") : t("user.darkMode")}</span>
                  </button>
                  <button
                    className="user-dropdown-item user-dropdown-item-danger"
                    onClick={handleLogout}
                  >
                    <LogOut size={16} />
                    <span>{t("user.logout")}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <LogoutDialog
        open={showLogoutDialog}
        onCancel={() => setShowLogoutDialog(false)}
        onConfirm={() => {
          setShowLogoutDialog(false);
          onLogout();
        }}
      />

    </header>
  );
}
