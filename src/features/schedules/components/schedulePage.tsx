// src/features/schedules/components/schedulePage.tsx

"use client";

import {
  BriefcaseBusiness,
  ChevronLeft,
  ChevronRight,
  Coffee,
  FileText,
  Moon,
  Pencil,
  RefreshCw,
  Search,
  Sun,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSession } from "@/app/lib/session-context";
import {
  getKhmerPublicHolidaysForYear,
  isKhmerPublicHoliday,
  WORK_RULES,
} from "@/server/modules/attendance/utils/attendanceData";
import { LEAVE_TYPE_LABELS } from "@/shared/types";
import type {
  AttendanceCorrectionRequest,
  AttendanceSnapshot,
  PermissionRequest,
  SessionUser,
} from "@/shared/types";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import type { KhmerHoliday } from "khmer-chhankitek-calendar";

type ViewMode = "weekly" | "monthly" | "daily" | "requests";
type RequestFilter = "all" | "pending" | "approved" | "rejected";
type Translate = (key: TranslationKey) => string;

const REQUESTS_PER_PAGE = 10;
const DAILY_PER_PAGE = 10;

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function parseIsoDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function toIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function getWeekStart(date: Date) {
  const next = new Date(date);
  const day = next.getDay();
  const offset = day === 0 ? -6 : 1 - day;
  next.setDate(next.getDate() + offset);
  return next;
}

function leaveTypeLabel(lt: string | undefined, t: Translate): string {
  if (!lt) return "";
  const map: Record<string, TranslationKey> = {
    annual: "perm.leaveAnnual",
    sick: "perm.leaveSick",
    maternity: "perm.leaveMaternity",
    unpaid: "perm.leaveUnpaid",
    special: "perm.leaveSpecial",
  };
  const key = map[lt];
  if (key) return t(key);
  return LEAVE_TYPE_LABELS[lt as keyof typeof LEAVE_TYPE_LABELS] || lt;
}

function correctionStatusLabel(status: string, t: Translate): string {
  if (status === "approved") return t("sched.statusApproved");
  if (status === "rejected") return t("sched.statusRejected");
  return t("sched.statusPending");
}

/* ── Shared sub-components ─────────────────────────────────── */

function PermissionBox({ permission }: { permission: PermissionRequest }) {
  const { t } = useLanguage();
  return (
    <div className="schedule-perm-box">
      <div className="schedule-perm-box-head">
        <FileText size={14} />
        <span>{t("sched.permission")}</span>
      </div>
      <div className="schedule-perm-box-body">
        <span className="schedule-perm-type">{leaveTypeLabel(permission.leaveType, t)}</span>
        {permission.reason && (
          <p className="schedule-perm-reason">{permission.reason}</p>
        )}
      </div>
    </div>
  );
}

function CorrectionBox({ correction }: { correction: AttendanceCorrectionRequest }) {
  const { t } = useLanguage();
  const lines = [
    correction.requestedCheckIn ? `${t("sched.checkIn")}: ${correction.requestedCheckIn}` : "",
    correction.requestedLunchOut ? `${t("sched.lunch")}: ${correction.requestedLunchOut}` : "",
    correction.requestedAfternoonIn ? `${t("sched.afternoonSession")}: ${correction.requestedAfternoonIn}` : "",
    correction.requestedCheckOut ? `${t("sched.checkOut")}: ${correction.requestedCheckOut}` : "",
    correction.returnTime ? `${t("sched.returnTime")}: ${correction.returnTime}` : "",
  ].filter(Boolean);

  return (
    <div className="schedule-corr-box">
      <div className="schedule-corr-box-head">
        <Pencil size={14} />
        <span>{t("sched.correction")}</span>
        <span className={`schedule-corr-status schedule-corr-status--${correction.status}`}>
          {correctionStatusLabel(correction.status, t)}
        </span>
      </div>
      <div className="schedule-corr-box-body">
        {lines.map((line) => (
          <span key={line} className="schedule-corr-time">{line}</span>
        ))}
        {correction.reason && (
          <p className="schedule-corr-reason">{correction.reason}</p>
        )}
      </div>
    </div>
  );
}

/* ── Weekly day card ───────────────────────────────────────── */

function WeekDayCard({
  date,
  permission,
  corrections,
  holiday,
  isDayOff,
  isToday,
  isSelected,
  onSelect,
}: {
  date: Date;
  permission: PermissionRequest | undefined;
  corrections: AttendanceCorrectionRequest[];
  holiday: KhmerHoliday | null;
  isDayOff: boolean;
  isToday: boolean;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const { t, language } = useLanguage();
  const locale = language === "km" ? "km" : "en-US";
  const isWeekend = date.getDay() === 0 || date.getDay() === 6;
  const dayName = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date);
  const dateLabel = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date);

  return (
    <div
      className={`schedule-week-card${isDayOff ? " schedule-week-card--off" : ""}${isSelected && !isDayOff ? " schedule-week-card--selected" : ""}${isToday ? " schedule-week-card--today" : ""}`}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(); } }}
    >
      <div className="schedule-week-card-head">
        <span className="schedule-week-day-name">{dayName}</span>
        <span className="schedule-week-date">{dateLabel}</span>
        {isToday && (
          <span className="schedule-today-badge">{t("sched.today")}</span>
        )}
        {holiday && (
          <span className="schedule-holiday-badge" lang="km">{holiday.nameKm}</span>
        )}
      </div>

      {isDayOff ? (
        <div className="schedule-week-card-body schedule-week-card-body--off">
          <span className="schedule-work-time schedule-work-time--off">{t("sched.dayOff")}</span>
          {holiday && (
            <span className="schedule-closed-sub">{holiday.nameEn || holiday.nameKm}</span>
          )}
          {!holiday && isWeekend && (
            <span className="schedule-closed-sub">{t("sched.weekend")}</span>
          )}
        </div>
      ) : (
        <div className="schedule-week-card-body schedule-week-card-body--work">
          <span className="schedule-work-time">{WORK_RULES.start} – {WORK_RULES.end}</span>
          <span className="schedule-work-label">{t("sched.workingTime")}</span>
          {permission && <PermissionBox permission={permission} />}
          {corrections.map((correction) => (
            <CorrectionBox key={correction.id} correction={correction} />
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Main component ────────────────────────────────────────── */

function RuleRow({
  type,
  status,
  time,
}: {
  type: string;
  status: "early" | "normal" | "late";
  time: string;
}) {
  const { t } = useLanguage();
  const statusLabel = status === "early" ? t("sched.early") : status === "normal" ? t("sched.normal") : t("sched.late");
  return (
    <div className="schedule-rule-row">
      <span className="schedule-rule-type">{type}</span>
      <span className={`schedule-rule-badge schedule-rule-badge--${status}`}>
        <span className="schedule-rule-badge-dot" />
        {statusLabel}
      </span>
      <span className="schedule-rule-time">{time}</span>
    </div>
  );
}

export default function SchedulePage({
  snapshot,
  currentUser,
}: {
  snapshot: AttendanceSnapshot;
  currentUser: SessionUser | null;
}) {
  const { t, language } = useLanguage();
  const locale = language === "km" ? "km" : "en-US";
  const { refresh } = useSession();

  const role = currentUser?.role;
  const isPrivileged =
    role === "boss" || role === "super_admin" || role === "admin" || role === "hr";
  const ownStaffId = currentUser?.staffId || "";

  const [viewMode, setViewMode] = useState<ViewMode>("weekly");
  const [requestFilter, setRequestFilter] = useState<RequestFilter>("pending");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<string>(todayIso());
  const [anchorDate, setAnchorDate] = useState(todayIso());
  const [selectedDate, setSelectedDate] = useState(todayIso());
  const [selectedStaffId, setSelectedStaffId] = useState(
    isPrivileged ? snapshot.staff[0]?.id || ownStaffId : ownStaffId
  );
  const [staffSearch, setStaffSearch] = useState("");
  const [requestSearch, setRequestSearch] = useState("");
  const [requestPage, setRequestPage] = useState(1);
  const [dailyPage, setDailyPage] = useState(1);
  const [dailySearch, setDailySearch] = useState("");

  const today = todayIso();
  const selectedStaff = snapshot.staff.find((s) => s.id === selectedStaffId);

  // Staff options filtered by the search box (name / department / role).
  const filteredStaff = useMemo(() => {
    const query = staffSearch.trim().toLowerCase();
    if (!query) return snapshot.staff;
    return snapshot.staff.filter((staff) =>
      [staff.name, staff.department, staff.role]
        .some((value) => (value || "").toLowerCase().includes(query))
    );
  }, [snapshot.staff, staffSearch]);
  const selectedYear = parseIsoDate(anchorDate).getFullYear();
  const currentYear = parseIsoDate(today).getFullYear();

  // Locale-aware month / weekday labels.
  const monthsShort = useMemo(
    () => Array.from({ length: 12 }, (_, i) =>
      new Intl.DateTimeFormat(locale, { month: "short" }).format(new Date(2000, i, 1))),
    [locale]
  );
  const monthsFull = useMemo(
    () => Array.from({ length: 12 }, (_, i) =>
      new Intl.DateTimeFormat(locale, { month: "long" }).format(new Date(2000, i, 1))),
    [locale]
  );
  // Monday-first weekday short names (2000-01-03 is a Monday).
  const dayShort = useMemo(
    () => Array.from({ length: 7 }, (_, i) =>
      new Intl.DateTimeFormat(locale, { weekday: "short" }).format(new Date(2000, 0, 3 + i))),
    [locale]
  );

  // Year options: every year present in records plus current + selected year.
  const yearOptions = useMemo(() => {
    const years = new Set<number>();
    for (const record of snapshot.records) {
      const year = Number(record.date.slice(0, 4));
      if (Number.isFinite(year)) years.add(year);
    }
    years.add(currentYear);
    years.add(selectedYear);
    return Array.from(years).sort((a, b) => b - a);
  }, [snapshot.records, currentYear, selectedYear]);

  // Permissions for selected staff indexed by covered date.
  const permissionByDate = useMemo(() => {
    const map = new Map<string, PermissionRequest>();
    for (const permission of snapshot.permissions) {
      if (permission.staffId !== selectedStaffId) continue;
      if (permission.status !== "approved") continue;
      const from = permission.fromDate;
      const to = permission.toDate || permission.fromDate;
      for (const date of datesBetween(from, to)) {
        map.set(date, permission);
      }
    }
    return map;
  }, [snapshot.permissions, selectedStaffId]);

  // Corrections for selected staff indexed by their target date.
  const correctionByDate = useMemo(() => {
    const map = new Map<string, AttendanceCorrectionRequest[]>();
    for (const correction of snapshot.corrections) {
      if (correction.staffId !== selectedStaffId) continue;
      const list = map.get(correction.date) || [];
      list.push(correction);
      map.set(correction.date, list);
    }
    return map;
  }, [snapshot.corrections, selectedStaffId]);

  // Public holidays for the selected year.
  const publicHolidays = useMemo(
    () => getKhmerPublicHolidaysForYear(selectedYear),
    [selectedYear]
  );

  // ── Weekly view data ──────────────────────────────────────
  const weekStart = useMemo(() => getWeekStart(parseIsoDate(anchorDate)), [anchorDate]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart]
  );

  // Weeks in the selected year for offset-based pagination.
  const weeksOfYear = useMemo(() => {
    const yearStart = new Date(selectedYear, 0, 1);
    const firstWeekStart = getWeekStart(yearStart);
    const yearEnd = new Date(selectedYear, 11, 31);
    const weeks: Date[] = [];
    let cursor = new Date(firstWeekStart);
    while (cursor <= yearEnd) {
      weeks.push(new Date(cursor));
      cursor = addDays(cursor, 7);
    }
    return weeks;
  }, [selectedYear]);

  const currentWeekIndex = useMemo(() => {
    const idx = weeksOfYear.findIndex((w) => toIsoDate(w) === toIsoDate(weekStart));
    return idx >= 0 ? idx : 0;
  }, [weeksOfYear, weekStart]);

  // ── Monthly view data ─────────────────────────────────────
  const anchorMonth = parseIsoDate(anchorDate).getMonth();
  const anchorMonthYear = parseIsoDate(anchorDate).getFullYear();

  const monthDays = useMemo(() => {
    const daysInMonth = new Date(anchorMonthYear, anchorMonth + 1, 0).getDate();
    return Array.from({ length: daysInMonth }, (_, i) =>
      new Date(anchorMonthYear, anchorMonth, i + 1)
    );
  }, [anchorMonthYear, anchorMonth]);

  // Offset (in columns) before the 1st of the month, Mon=0 .. Sun=6.
  const firstDayOffset = useMemo(() => {
    const first = monthDays[0];
    if (!first) return 0;
    return first.getDay() === 0 ? 6 : first.getDay() - 1;
  }, [monthDays]);

  // ── Daily view data (all users, day-by-day) ───────────────
  const dailyStaff = useMemo(
    () => (isPrivileged ? snapshot.staff : snapshot.staff.filter((s) => s.id === ownStaffId)),
    [isPrivileged, snapshot.staff, ownStaffId]
  );

  const dailyRows = useMemo(() => {
    const query = dailySearch.trim().toLowerCase();
    return dailyStaff
      .filter((staff) => {
        if (!query) return true;
        return [staff.name, staff.department, staff.role]
          .some((value) => (value || "").toLowerCase().includes(query));
      })
      .map((staff) => {
        const permission = snapshot.permissions.find(
          (p) =>
            p.staffId === staff.id &&
            p.status === "approved" &&
            selectedDate >= p.fromDate &&
            selectedDate <= (p.toDate || p.fromDate)
        );
        const corrections = snapshot.corrections.filter(
          (c) => c.staffId === staff.id && c.date === selectedDate
        );
        return { staff, permission, corrections };
      });
  }, [dailyStaff, snapshot.permissions, snapshot.corrections, selectedDate, dailySearch]);

  // Reset to the first page whenever the selected day or search changes.
  useEffect(() => {
    setDailyPage(1);
  }, [selectedDate, dailySearch]);

  const dailyPageCount = Math.max(1, Math.ceil(dailyRows.length / DAILY_PER_PAGE));
  const currentDailyPage = Math.min(dailyPage, dailyPageCount);
  const pagedDailyRows = useMemo(() => {
    const start = (currentDailyPage - 1) * DAILY_PER_PAGE;
    return dailyRows.slice(start, start + DAILY_PER_PAGE);
  }, [dailyRows, currentDailyPage]);

  // ── Navigation handlers ───────────────────────────────────
  function changeViewMode(next: ViewMode) {
    setViewMode(next);
  }

  function changeStaff(next: string) {
    setSelectedStaffId(next);
  }

  function changeStaffSearch(next: string) {
    setStaffSearch(next);
  }

  function selectYear(year: number) {
    const current = parseIsoDate(anchorDate);
    const daysInMonth = new Date(year, current.getMonth() + 1, 0).getDate();
    const day = Math.min(current.getDate(), daysInMonth);
    setAnchorDate(toIsoDate(new Date(year, current.getMonth(), day)));
  }

  function moveWeek(delta: number) {
    setAnchorDate(toIsoDate(addDays(parseIsoDate(anchorDate), delta * 7)));
  }

  function jumpToToday() {
    setAnchorDate(today);
    setSelectedDate(today);
  }

  function jumpToMonthInYear(month: number) {
    setAnchorDate(toIsoDate(new Date(selectedYear, month, 1)));
  }

  function selectMonth(month: number) {
    setAnchorDate(toIsoDate(new Date(anchorMonthYear, month, 1)));
  }

  function moveMonth(delta: number) {
    const next = new Date(anchorMonthYear, anchorMonth + delta, 1);
    setAnchorDate(toIsoDate(next));
  }

  function moveDay(delta: number) {
    setSelectedDate(toIsoDate(addDays(parseIsoDate(selectedDate), delta)));
  }

  function changeDay(next: string) {
    if (next) setSelectedDate(next);
  }

  // Manual refresh of the underlying snapshot (used by the Requests view).
  async function manualRefresh() {
    setRefreshing(true);
    await refresh({ showLoader: false, scope: "full" });
    setRefreshing(false);
    setLastRefreshed(
      new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(new Date())
    );
  }

  // Auto-fetch new requests every 30s while the Requests view is open.
  useEffect(() => {
    if (viewMode !== "requests" || !autoRefresh) return;
    const interval = setInterval(() => {
      refresh({ showLoader: false, scope: "full" }).then(() => {
        setLastRefreshed(
          new Intl.DateTimeFormat(locale, {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          }).format(new Date())
        );
      });
    }, 30000);
    return () => clearInterval(interval);
  }, [viewMode, autoRefresh, refresh, locale]);

  // ── Requests view data (all permission + correction requests) ──
  const staffNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const staff of snapshot.staff) map.set(staff.id, staff.name);
    return map;
  }, [snapshot.staff]);

  const allRequests = useMemo(() => {
    const permissions = snapshot.permissions.map((permission) => ({
      id: permission.id,
      kind: "permission" as const,
      staffId: permission.staffId,
      staffName: permission.staffName || staffNameById.get(permission.staffId) || "",
      date: permission.fromDate,
      status: permission.status as string,
      leaveType: permission.leaveType as string | undefined,
      reason: permission.reason,
      createdAt: permission.createdAt,
    }));
    const corrections = snapshot.corrections.map((correction) => ({
      id: correction.id,
      kind: "correction" as const,
      staffId: correction.staffId,
      staffName: correction.staffName || staffNameById.get(correction.staffId) || "",
      date: correction.date,
      status: correction.status as string,
      leaveType: undefined as string | undefined,
      reason: correction.reason,
      createdAt: correction.createdAt,
    }));
    return [...permissions, ...corrections].sort((a, b) => {
      const aTime = Date.parse(a.createdAt) || 0;
      const bTime = Date.parse(b.createdAt) || 0;
      return bTime - aTime;
    });
  }, [snapshot.permissions, snapshot.corrections, staffNameById]);

  const filteredRequests = useMemo(() => {
    const query = requestSearch.trim().toLowerCase();
    return allRequests.filter((request) => {
      const matchesStatus = requestFilter === "all" || request.status === requestFilter;
      if (!matchesStatus) return false;
      if (!query) return true;
      return [request.staffName, request.reason, request.date, request.kind]
        .some((value) => (value || "").toLowerCase().includes(query));
    });
  }, [allRequests, requestFilter, requestSearch]);

  // Reset to the first page whenever the filter or search changes.
  useEffect(() => {
    setRequestPage(1);
  }, [requestFilter, requestSearch]);

  const requestPageCount = Math.max(1, Math.ceil(filteredRequests.length / REQUESTS_PER_PAGE));
  const currentRequestPage = Math.min(requestPage, requestPageCount);
  const pagedRequests = useMemo(() => {
    const start = (currentRequestPage - 1) * REQUESTS_PER_PAGE;
    return filteredRequests.slice(start, start + REQUESTS_PER_PAGE);
  }, [filteredRequests, currentRequestPage]);

  const requestCounts = useMemo(() => {
    return {
      all: allRequests.length,
      pending: allRequests.filter((r) => r.status === "pending").length,
      approved: allRequests.filter((r) => r.status === "approved").length,
      rejected: allRequests.filter((r) => r.status === "rejected").length,
    };
  }, [allRequests]);

  const weekEnd = addDays(weekStart, 6);
  const fmtShort = (d: Date) => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(d);
  const weekLabel = `${fmtShort(weekStart)} – ${fmtShort(weekEnd)}, ${weekStart.getFullYear()}`;

  // Build a lookup for fast holiday checks within the current year.
  const holidayByDate = useMemo(() => {
    const map = new Map<string, KhmerHoliday>();
    for (const h of publicHolidays) map.set(h.date, h);
    return map;
  }, [publicHolidays]);

  function dayInfo(iso: string) {
    const date = parseIsoDate(iso);
    const holiday = holidayByDate.get(iso) || isKhmerPublicHoliday(iso);
    const isWeekendDay = date.getDay() === 0 || date.getDay() === 6;
    const isOff = isWeekendDay || !!holiday;
    return { iso, date, holiday, isOff, isWeekendDay };
  }

  // Resolved after `holidayByDate` / `dayInfo` are defined to avoid a
  // temporal-dead-zone access during render.
  const dailySelectedInfo = dayInfo(selectedDate);

  return (
    <section className="schedule-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">{t("sched.eyebrow")}</p>
          <h1 className="page-title">{t("sched.title")}</h1>
          <p className="page-subtitle">
            {t("sched.subtitle")}
          </p>
        </div>
        <div className="schedule-header-actions">
          <label className="schedule-year-select">
            <span>{t("sched.year")}</span>
            <select
              value={selectedYear}
              onChange={(e) => selectYear(Number(e.target.value))}
            >
              {yearOptions.map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </label>
          <div className="schedule-view-toggle" role="group" aria-label={t("sched.viewLabel")}>
            <button
              type="button"
              className={viewMode === "weekly" ? "active" : ""}
              onClick={() => changeViewMode("weekly")}
            >
              {t("sched.weekly")}
            </button>
            <button
              type="button"
              className={viewMode === "monthly" ? "active" : ""}
              onClick={() => changeViewMode("monthly")}
            >
              {t("sched.monthly")}
            </button>
            <button
              type="button"
              className={viewMode === "daily" ? "active" : ""}
              onClick={() => changeViewMode("daily")}
            >
              {t("sched.daily")}
            </button>
            {isPrivileged && (
              <button
                type="button"
                className={viewMode === "requests" ? "active" : ""}
                onClick={() => changeViewMode("requests")}
              >
                {t("sched.requests")}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Staff selector for privileged roles (weekly / monthly) */}
      {isPrivileged && viewMode !== "daily" && viewMode !== "requests" && (
        <div className="card schedule-staff-card">
          <div className="schedule-staff-selector">
            <span className="schedule-staff-avatar" aria-hidden="true">
              {selectedStaff?.photoUrl ? (
                <img src={selectedStaff.photoUrl} alt="" />
              ) : (
                (selectedStaff?.name || "?")
                  .split(" ")
                  .map((part) => part[0])
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()
              )}
            </span>
            <div className="schedule-staff-search">
              <Search size={15} className="schedule-staff-search-icon" />
              <input
                type="text"
                value={staffSearch}
                onChange={(e) => changeStaffSearch(e.target.value)}
                placeholder={t("sched.searchStaff")}
                aria-label={t("sched.searchStaff")}
              />
              {staffSearch && (
                <button
                  type="button"
                  className="schedule-staff-search-clear"
                  onClick={() => changeStaffSearch("")}
                  aria-label={t("sched.clearSearch")}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="schedule-staff-field">
              <label htmlFor="schedule-staff">{t("sched.staff")}</label>
              <select
                id="schedule-staff"
                value={selectedStaffId}
                onChange={(e) => changeStaff(e.target.value)}
              >
                {filteredStaff.length === 0 && (
                  <option value={selectedStaffId} disabled>{t("sched.noStaff")}</option>
                )}
                {filteredStaff.map((staff) => (
                  <option key={staff.id} value={staff.id}>{staff.name}</option>
                ))}
              </select>
            </div>
            {selectedStaff && (
              <span className="schedule-staff-meta">
                {selectedStaff.department} · {selectedStaff.role}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Legend */}
      <div className="schedule-legend">
        <span><Sun size={13} /> {t("sched.morningSession")}</span>
        <span><Coffee size={13} /> {t("sched.afternoonSession")}</span>
        <span><FileText size={13} /> {t("sched.permission")}</span>
        <span><Pencil size={13} /> {t("sched.correction")}</span>
        <span><Moon size={13} /> {t("sched.officeClosed")}</span>
      </div>

      {/* ── Weekly view ─────────────────────────────────────── */}
      {viewMode === "weekly" && (
        <div className="schedule-weekly-view">
          <div className="schedule-week-toolbar">
            <button
              type="button"
              className="schedule-nav-btn"
              onClick={() => moveWeek(-1)}
              aria-label={t("sched.prevWeek")}
              title={t("sched.prevWeek")}
            >
              <ChevronLeft size={18} />
            </button>
            <div className="schedule-week-label">
              <strong>{weekLabel}</strong>
              <span className="muted">{t("sched.week")} {currentWeekIndex + 1} {t("sched.of")} {weeksOfYear.length}</span>
            </div>
            <button
              type="button"
              className="schedule-nav-btn"
              onClick={() => moveWeek(1)}
              aria-label={t("sched.nextWeek")}
              title={t("sched.nextWeek")}
            >
              <ChevronRight size={18} />
            </button>
            <button
              type="button"
              className="btn secondary schedule-today-btn"
              onClick={jumpToToday}
            >
              {t("sched.today")}
            </button>
          </div>

          {/* Month offset tabs */}
          <nav className="schedule-month-tabs" aria-label={t("sched.monthsLabel")}>
            {monthsShort.map((label, index) => {
              const isActive = index === parseIsoDate(anchorDate).getMonth();
              return (
                <button
                  key={label}
                  type="button"
                  className={`schedule-month-tab${isActive ? " active" : ""}`}
                  onClick={() => jumpToMonthInYear(index)}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="schedule-week-grid">
            {weekDays.map((day) => {
              const info = dayInfo(toIsoDate(day));
              return (
                <WeekDayCard
                  key={info.iso}
                  date={day}
                  permission={permissionByDate.get(info.iso)}
                  corrections={correctionByDate.get(info.iso) || []}
                  holiday={info.holiday}
                  isDayOff={info.isOff}
                  isToday={info.iso === today}
                  isSelected={info.iso === selectedDate}
                  onSelect={() => setSelectedDate(info.iso)}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* ── Monthly view ────────────────────────────────────── */}
      {viewMode === "monthly" && (
        <div className="schedule-monthly-view">
          <div className="schedule-month-toolbar">
            <div className="schedule-month-nav">
              <button
                type="button"
                className="schedule-nav-btn"
                onClick={() => moveMonth(-1)}
                aria-label={t("sched.prevMonth")}
                title={t("sched.prevMonth")}
              >
                <ChevronLeft size={18} />
              </button>
              <strong>{monthsFull[anchorMonth]} {anchorMonthYear}</strong>
              <button
                type="button"
                className="schedule-nav-btn"
                onClick={() => moveMonth(1)}
                aria-label={t("sched.nextMonth")}
                title={t("sched.nextMonth")}
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <span className="muted schedule-month-page-info">
              {t("sched.page")} {anchorMonth + 1} {t("sched.of")} 12
            </span>
          </div>

          {/* Month offset tabs */}
          <nav className="schedule-month-tabs" aria-label={t("sched.monthsLabel")}>
            {monthsShort.map((label, index) => (
              <button
                key={label}
                type="button"
                className={`schedule-month-tab${index === anchorMonth ? " active" : ""}`}
                onClick={() => selectMonth(index)}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Weekday headers */}
          <div className="schedule-month-weekdays">
            {dayShort.map((day, i) => (
              <span key={i}>{day}</span>
            ))}
          </div>

          {/* Calendar grid */}
          <div className="schedule-month-grid">
            {Array.from({ length: firstDayOffset }).map((_, i) => (
              <span key={`blank-${i}`} className="schedule-month-cell schedule-month-cell--blank" />
            ))}
            {monthDays.map((day) => {
              const info = dayInfo(toIsoDate(day));
              const isSelected = info.iso === selectedDate;
              const isOff = info.isWeekendDay || !!info.holiday;
              const hasPermission = permissionByDate.has(info.iso);
              const hasCorrection = correctionByDate.has(info.iso);
              return (
                <button
                  key={info.iso}
                  type="button"
                  className={`schedule-month-cell${isOff ? " schedule-month-cell--off" : ""}${isSelected ? " schedule-month-cell--selected" : ""}${info.iso === today ? " schedule-month-cell--today" : ""}`}
                  onClick={() => setSelectedDate(info.iso)}
                >
                  <span className="schedule-month-cell-day">{day.getDate()}</span>
                  {info.holiday ? (
                    <span className="schedule-month-cell-status schedule-month-cell-status--holiday" lang="km" title={info.holiday.nameEn || info.holiday.nameKm}>
                      {info.holiday.nameKm}
                    </span>
                  ) : info.isWeekendDay ? (
                    <span className="schedule-month-cell-status schedule-month-cell-status--off">{t("sched.weekend")}</span>
                  ) : (
                    <span className="schedule-month-cell-status schedule-month-cell-status--work">{t("sched.working")}</span>
                  )}
                  {hasPermission && !isOff && (
                    <span className="schedule-month-cell-perm-dot" title={t("sched.permission")} />
                  )}
                  {hasCorrection && !isOff && (
                    <span className="schedule-month-cell-corr-dot" title={t("sched.correction")} />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Daily view (all users, day-by-day) ──────────────── */}
      {viewMode === "daily" && (
        <div className="schedule-daily-view">
          <div className="schedule-day-toolbar">
            <button
              type="button"
              className="schedule-nav-btn"
              onClick={() => moveDay(-1)}
              aria-label={t("sched.prevDay")}
              title={t("sched.prevDay")}
            >
              <ChevronLeft size={18} />
            </button>
            <label className="schedule-day-picker">
              <span>{t("sched.filterByDay")}</span>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => changeDay(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="schedule-nav-btn"
              onClick={() => moveDay(1)}
              aria-label={t("sched.nextDay")}
              title={t("sched.nextDay")}
            >
              <ChevronRight size={18} />
            </button>
            <button
              type="button"
              className="btn secondary schedule-today-btn"
              onClick={() => setSelectedDate(today)}
            >
              {t("sched.today")}
            </button>
            <span className="schedule-day-summary">
              {new Intl.DateTimeFormat(locale, {
                weekday: "long",
                year: "numeric",
                month: "long",
                day: "numeric",
              }).format(dailySelectedInfo.date)}
              {dailySelectedInfo.holiday && (
                <span className="schedule-holiday-badge" lang="km">
                  {dailySelectedInfo.holiday.nameKm}
                </span>
              )}
              {!dailySelectedInfo.holiday && dailySelectedInfo.isOff && (
                <span className="schedule-day-off-badge">{t("sched.dayOff")}</span>
              )}
            </span>
            <div className="schedule-request-search schedule-daily-search">
              <Search size={15} className="schedule-request-search-icon" />
              <input
                type="text"
                value={dailySearch}
                onChange={(e) => setDailySearch(e.target.value)}
                placeholder={t("sched.searchStaff")}
                aria-label={t("sched.searchStaff")}
              />
              {dailySearch && (
                <button
                  type="button"
                  className="schedule-request-search-clear"
                  onClick={() => setDailySearch("")}
                  aria-label={t("sched.clearSearch")}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          <div className="card schedule-daily-card">
            <div className="schedule-daily-head">
              <span>{t("sched.staff")}</span>
              <span>{t("sched.permission")}</span>
              <span>{t("sched.correction")}</span>
            </div>
            {dailyRows.length === 0 && (
              <p className="muted schedule-daily-empty">{t("sched.noStaff")}</p>
            )}
            {pagedDailyRows.map(({ staff, permission, corrections }) => (
              <div className="schedule-daily-row" key={staff.id}>
                <div className="schedule-daily-staff">
                  <span className="schedule-daily-staff-name">{staff.name}</span>
                  <span className="schedule-daily-staff-meta">
                    {staff.department} · {staff.role}
                  </span>
                </div>
                <div className="schedule-daily-cell">
                  {permission ? (
                    <PermissionBox permission={permission} />
                  ) : (
                    <span className="schedule-daily-none">{t("sched.noPermission")}</span>
                  )}
                </div>
                <div className="schedule-daily-cell">
                  {corrections.length > 0 ? (
                    corrections.map((correction) => (
                      <CorrectionBox key={correction.id} correction={correction} />
                    ))
                  ) : (
                    <span className="schedule-daily-none">{t("sched.noCorrection")}</span>
                  )}
                </div>
              </div>
            ))}
            {dailyRows.length > 0 && (
              <div className="schedule-requests-pagination">
                <button
                  type="button"
                  className="schedule-req-page-btn"
                  onClick={() => setDailyPage((p) => Math.max(1, p - 1))}
                  disabled={currentDailyPage <= 1}
                  aria-label={t("sched.prevPage")}
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="schedule-requests-page-status">
                  {t("sched.page")} <strong>{currentDailyPage}</strong> {t("sched.of")} {dailyPageCount}
                </span>
                <button
                  type="button"
                  className="schedule-req-page-btn"
                  onClick={() => setDailyPage((p) => Math.min(dailyPageCount, p + 1))}
                  disabled={currentDailyPage >= dailyPageCount}
                  aria-label={t("sched.nextPage")}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Requests view (all permission + correction requests) ── */}
      {viewMode === "requests" && isPrivileged && (
        <div className="schedule-requests-view">
          <div className="schedule-requests-toolbar">
            <div className="schedule-req-filters" role="group" aria-label={t("sched.filterByStatus")}>
              {(["pending", "approved", "rejected", "all"] as RequestFilter[]).map((filter) => (
                <button
                  key={filter}
                  type="button"
                  className={`schedule-req-filter${requestFilter === filter ? " active" : ""}`}
                  onClick={() => setRequestFilter(filter)}
                >
                  {filter === "all" ? t("sched.filterAll") : correctionStatusLabel(filter, t)}
                  <span className="schedule-req-count">{requestCounts[filter]}</span>
                </button>
              ))}
            </div>
            <div className="schedule-request-search">
              <Search size={15} className="schedule-request-search-icon" />
              <input
                type="text"
                value={requestSearch}
                onChange={(e) => setRequestSearch(e.target.value)}
                placeholder={t("sched.searchRequests")}
                aria-label={t("sched.searchRequests")}
              />
              {requestSearch && (
                <button
                  type="button"
                  className="schedule-request-search-clear"
                  onClick={() => setRequestSearch("")}
                  aria-label={t("sched.clearSearch")}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="schedule-requests-actions">
              <label className="schedule-auto-refresh">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                />
                <span>{t("sched.autoRefresh")}</span>
              </label>
              <span className="schedule-requests-updated">
                {t("sched.lastUpdated")}: {lastRefreshed}
              </span>
              <button
                type="button"
                className="btn secondary schedule-refresh-btn"
                onClick={manualRefresh}
                disabled={refreshing}
              >
                <RefreshCw size={15} className={refreshing ? "schedule-refresh-spin" : ""} />
                {t("sched.refreshNow")}
              </button>
            </div>
          </div>

          <div className="card schedule-requests-card">
            <div className="schedule-requests-head">
              <span>{t("sched.staff")}</span>
              <span>{t("sched.type")}</span>
              <span>{t("sched.date")}</span>
              <span>{t("sched.status")}</span>
              <span>{t("sched.reason")}</span>
            </div>
            {filteredRequests.length === 0 && (
              <p className="muted schedule-requests-empty">{t("sched.noRequests")}</p>
            )}
            {pagedRequests.map((request) => (
              <div className="schedule-requests-row" key={`${request.kind}-${request.id}`}>
                <div className="schedule-requests-staff">
                  <span className="schedule-requests-staff-name">{request.staffName}</span>
                </div>
                <div className="schedule-requests-cell">
                  <span className={`schedule-req-kind schedule-req-kind--${request.kind}`}>
                    {request.kind === "permission" ? <FileText size={13} /> : <Pencil size={13} />}
                    {request.kind === "permission" ? t("sched.permission") : t("sched.correction")}
                  </span>
                </div>
                <div className="schedule-requests-cell">
                  <span className="schedule-requests-date">{request.date}</span>
                </div>
                <div className="schedule-requests-cell">
                  <span className={`schedule-corr-status schedule-corr-status--${request.status}`}>
                    {correctionStatusLabel(request.status, t)}
                  </span>
                </div>
                <div className="schedule-requests-cell">
                  <span className="schedule-requests-reason">{request.reason || "—"}</span>
                </div>
              </div>
            ))}
            {filteredRequests.length > 0 && (
              <div className="schedule-requests-pagination">
                <button
                  type="button"
                  className="schedule-req-page-btn"
                  onClick={() => setRequestPage((p) => Math.max(1, p - 1))}
                  disabled={currentRequestPage <= 1}
                  aria-label={t("sched.prevPage")}
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="schedule-requests-page-status">
                  {t("sched.page")} <strong>{currentRequestPage}</strong> {t("sched.of")} {requestPageCount}
                </span>
                <button
                  type="button"
                  className="schedule-req-page-btn"
                  onClick={() => setRequestPage((p) => Math.min(requestPageCount, p + 1))}
                  disabled={currentRequestPage >= requestPageCount}
                  aria-label={t("sched.nextPage")}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Attendance rules ────────────────────────────────── */}
      <div className="card schedule-rules-card">
        <h2 className="section-title">{t("sched.attendanceRules")}</h2>
        <div className="schedule-sessions-grid">
          <div className="schedule-session">
            <div className="schedule-session-header">
              <span className="schedule-session-icon schedule-session-icon--morning"><Sun size={16} /></span>
              <span>{t("sched.morningSessionTitle")}</span>
            </div>
            <div className="schedule-rule-table">
              <div className="schedule-rule-table-head">
                <span>{t("sched.type")}</span>
                <span>{t("sched.status")}</span>
                <span>{t("sched.time")}</span>
              </div>
              <RuleRow type={t("sched.checkIn")} status="early" time="Before 7:30 – 7:50 AM" />
              <RuleRow type={t("sched.checkIn")} status="normal" time="7:50 – 8:10 AM" />
              <RuleRow type={t("sched.checkIn")} status="late" time="After 8:10 – 8:30 AM" />
              <RuleRow type={t("sched.lunch")} status="early" time="Before 11:35 AM" />
              <RuleRow type={t("sched.lunch")} status="normal" time="11:50 – 12:10 PM" />
              <RuleRow type={t("sched.lunch")} status="late" time="After 12:20 PM" />
            </div>
          </div>

          <div className="schedule-session">
            <div className="schedule-session-header">
              <span className="schedule-session-icon schedule-session-icon--afternoon"><Coffee size={16} /></span>
              <span>{t("sched.afternoonSessionTitle")}</span>
            </div>
            <div className="schedule-rule-table">
              <div className="schedule-rule-table-head">
                <span>{t("sched.type")}</span>
                <span>{t("sched.status")}</span>
                <span>{t("sched.time")}</span>
              </div>
              <RuleRow type={t("sched.checkIn")} status="early" time="Before 12:30 – 12:50 PM" />
              <RuleRow type={t("sched.checkIn")} status="normal" time="12:50 – 1:10 PM" />
              <RuleRow type={t("sched.checkIn")} status="late" time="After 1:10 – 1:30 PM" />
              <RuleRow type={t("sched.checkOut")} status="early" time="Before 4:30 – 4:50 PM" />
              <RuleRow type={t("sched.checkOut")} status="normal" time="4:50 – 5:10 PM" />
              <RuleRow type={t("sched.checkOut")} status="late" time="After 5:10 – 5:30 PM" />
            </div>
          </div>
        </div>

        <div className="schedule-session schedule-session--permission">
          <div className="schedule-session-header">
            <span className="schedule-session-icon schedule-session-icon--permission"><BriefcaseBusiness size={16} /></span>
            <span>{t("sched.permission")}</span>
          </div>
          <p className="muted" style={{ fontSize: "0.78rem", padding: "0 0.3rem", margin: 0 }}>
            {t("sched.permissionDesc")}
          </p>
        </div>
      </div>
    </section>
  );
}

/* ── Helpers ───────────────────────────────────────────────── */

function datesBetween(fromIso: string, toIso: string) {
  const result: string[] = [];
  if (!fromIso || !toIso) return result;
  const cursor = parseIsoDate(fromIso);
  const end = parseIsoDate(toIso);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(end.getTime()) || cursor > end) return result;
  while (cursor <= end) {
    result.push(toIsoDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return result;
}