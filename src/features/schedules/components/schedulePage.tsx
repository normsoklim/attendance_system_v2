// src/features/schedules/components/schedulePage.tsx

"use client";

import {
  BriefcaseBusiness,
  ChevronLeft,
  ChevronRight,
  Coffee,
  FileText,
  Moon,
  Sun,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  getKhmerPublicHolidaysForYear,
  isKhmerPublicHoliday,
  WORK_RULES,
} from "@/server/modules/attendance/utils/attendanceData";
import { LEAVE_TYPE_LABELS } from "@/shared/types";
import type {
  AttendanceSnapshot,
  PermissionRequest,
  SessionUser,
} from "@/shared/types";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import type { KhmerHoliday } from "khmer-chhankitek-calendar";

type ViewMode = "weekly" | "monthly";
type Translate = (key: TranslationKey) => string;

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

/* ── Weekly day card ───────────────────────────────────────── */

function WeekDayCard({
  date,
  permission,
  holiday,
  isDayOff,
  isToday,
  isSelected,
  onSelect,
}: {
  date: Date;
  permission: PermissionRequest | undefined;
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

  const isPrivileged = currentUser?.role === "boss" || currentUser?.role === "super_admin";
  const ownStaffId = currentUser?.staffId || "";

  const [viewMode, setViewMode] = useState<ViewMode>("weekly");
  const [anchorDate, setAnchorDate] = useState(todayIso());
  const [selectedDate, setSelectedDate] = useState(todayIso());
  const [selectedStaffId, setSelectedStaffId] = useState(
    isPrivileged ? snapshot.staff[0]?.id || ownStaffId : ownStaffId
  );

  const today = todayIso();
  const selectedStaff = snapshot.staff.find((s) => s.id === selectedStaffId);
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

  // ── Navigation handlers ───────────────────────────────────
  function changeViewMode(next: ViewMode) {
    setViewMode(next);
  }

  function changeStaff(next: string) {
    setSelectedStaffId(next);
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

  const weekEnd = addDays(weekStart, 6);
  const fmtShort = (d: Date) => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(d);
  const weekLabel = `${fmtShort(weekStart)} – ${fmtShort(weekEnd)}, ${weekStart.getFullYear()}`;

  // Build a lookup for fast holiday checks within the current year.
  const holidayByDate = useMemo(() => {
    const map = new Map<string, KhmerHoliday>();
    for (const h of publicHolidays) map.set(h.date, h);
    return map;
  }, [publicHolidays]);

  function dayInfo(date: Date) {
    const iso = toIsoDate(date);
    const holiday = holidayByDate.get(iso) || isKhmerPublicHoliday(iso);
    const isWeekendDay = date.getDay() === 0 || date.getDay() === 6;
    const isOff = isWeekendDay || !!holiday;
    return { iso, holiday, isOff };
  }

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
          </div>
        </div>
      </header>

      {/* Staff selector for privileged roles */}
      {isPrivileged && (
        <div className="card schedule-staff-card">
          <div className="schedule-staff-selector">
            <Users size={16} />
            <label htmlFor="schedule-staff">{t("sched.staff")}</label>
            <select
              id="schedule-staff"
              value={selectedStaffId}
              onChange={(e) => changeStaff(e.target.value)}
            >
              {snapshot.staff.map((staff) => (
                <option key={staff.id} value={staff.id}>{staff.name}</option>
              ))}
            </select>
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
              const info = dayInfo(day);
              return (
                <WeekDayCard
                  key={info.iso}
                  date={day}
                  permission={permissionByDate.get(info.iso)}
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
              const info = dayInfo(day);
              const isSelected = info.iso === selectedDate;
              const isWeekendDay = day.getDay() === 0 || day.getDay() === 6;
              const isOff = isWeekendDay || !!info.holiday;
              const hasPermission = permissionByDate.has(info.iso);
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
                  ) : isWeekendDay ? (
                    <span className="schedule-month-cell-status schedule-month-cell-status--off">{t("sched.weekend")}</span>
                  ) : (
                    <span className="schedule-month-cell-status schedule-month-cell-status--work">{t("sched.working")}</span>
                  )}
                  {hasPermission && !isOff && (
                    <span className="schedule-month-cell-perm-dot" title={t("sched.permission")} />
                  )}
                </button>
              );
            })}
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