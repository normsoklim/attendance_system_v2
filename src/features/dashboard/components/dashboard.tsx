// src/features/dashboard/components/dashboard.tsx
// Attendance Dashboard & Reports - Module 4
// Implements 4.1 Dashboard summary cards, 4.2 Dashboard charts, 4.3 Attendance table

"use client";

import {
  AlertTriangle,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  RefreshCw,
  Search,
  TrendingUp,
  UserCheck,
  X,
} from "lucide-react";
import Image from "next/image";
import { DataTable } from "@/components/common/DataTable";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  calculateWorkingHours,
  formatWorkingHours,
  getLateMinutes,
  isLate,
  WORK_RULES,
} from "@/server/modules/attendance/utils/workingHours";
import {
  getStaffInitials,
  isKhmerNonWorkingHoliday,
  minutesFromTime,
  shouldCountAbsenceForDate,
} from "@/server/modules/attendance/utils/attendanceData";
import type {
  AttendanceRecord,
  AttendanceSnapshot,
  StaffMember,
  UserProfile,
} from "@/shared/types";
import { useSession } from "@/app/lib/session-context";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import {
  buildModernCsvMatrix,
  downloadExcel,
  downloadModernCsv,
  printStyledTablePdf,
  type ExportRow,
} from "@/features/attendance-history/utils/export";
import { formatDateDisplay } from "@/lib/format/dates";

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function phnomPenhNow() {
  return new Date().toLocaleTimeString("en-US", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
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

function addDays(value: string, days: number) {
  const date = parseIsoDate(value);
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

/* Period filter (Day / Week / Month) — mirrors the range logic of the
   attendance-history page: weeks start on Monday, months are calendar months. */
type PeriodMode = "day" | "week" | "month";

function getWeekStartIso(value: string) {
  const date = parseIsoDate(value);
  const day = date.getDay();
  date.setDate(date.getDate() + (day === 0 ? -6 : 1 - day));
  return toIsoDate(date);
}

function getPeriodRange(anchorIso: string, mode: PeriodMode) {
  const anchor = parseIsoDate(anchorIso);
  let start: string;
  let end: string;
  if (mode === "week") {
    start = getWeekStartIso(anchorIso);
    end = addDays(start, 6);
  } else if (mode === "month") {
    start = toIsoDate(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
    end = toIsoDate(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0));
  } else {
    start = anchorIso;
    end = anchorIso;
  }
  const dates: string[] = [];
  for (let cursor = start; cursor <= end; cursor = addDays(cursor, 1)) {
    dates.push(cursor);
  }
  return { start, end, dates };
}

/** Working days inside a period: Mon–Fri, not a Khmer non-working holiday, not in the future. */
function getPeriodWorkingDates(dates: string[], mode: PeriodMode) {
  if (mode === "day") return dates;
  const today = todayIso();
  return dates.filter((date) => {
    if (date > today) return false;
    const weekday = parseIsoDate(date).getDay();
    if (weekday === 0 || weekday === 6) return false;
    return !isKhmerNonWorkingHoliday(date);
  });
}

function formatPeriodLabel(start: string, end: string, mode: PeriodMode) {
  if (mode === "day") return formatLongDate(start);
  if (mode === "month") {
    return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(parseIsoDate(start));
  }
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  const startLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: sameMonth ? undefined : "short",
  }).format(parseIsoDate(start));
  const endLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(parseIsoDate(end));
  return `${startLabel} – ${endLabel}`;
}

function formatTime(value?: string | null): string {
  if (!value) return "-";
  return value;
}

function formatLongDate(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(parseIsoDate(iso));
}

function statusClass(status: string) {
  return status.replace(/\s+/g, "-");
}

const STATUS_META: Record<string, { labelKey: TranslationKey; color: string; bg: string }> = {
  present: { labelKey: "dash.present", color: "#059669", bg: "#d1fae5" },
  late: { labelKey: "dash.late", color: "#b45309", bg: "#fef3c7" },
  early: { labelKey: "dash.earlyOut", color: "#1d4ed8", bg: "#dbeafe" },
  absent: { labelKey: "dash.absent", color: "#b91c1c", bg: "#fee2e2" },
  permission: { labelKey: "dash.permission", color: "#6d28d9", bg: "#ede9fe" },
  pending: { labelKey: "dash.pending", color: "#475569", bg: "#f1f5f9" },
  joined_event: { labelKey: "dash.joinedEvent", color: "#0369a1", bg: "#e0f2fe" },
};

/*──────────────────────────────────────────────────────────────*/
//  StatCard
/*──────────────────────────────────────────────────────────────*/

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  tone,
  progress,
  onClick,
}: {
  icon: React.ElementType;
  label: string;
  value: React.ReactNode;
  sub: string;
  tone: "present" | "late" | "absent" | "rate";
  progress?: number;
  onClick?: () => void;
}) {
  return (
    <article
      className={`stat-card stat-${tone}`}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      <div className="stat-head">
        <span className="stat-label">{label}</span>
        <span className="stat-icon">
          <Icon size={18} />
        </span>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-foot">
        <span className="stat-change">{sub}</span>
      </div>
      {progress !== undefined && (
        <div className="stat-progress">
          <span style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
        </div>
      )}
    </article>
  );
}

/*──────────────────────────────────────────────────────────────*/
//  Tooltips for charts
/*──────────────────────────────────────────────────────────────*/

function TooltipRow({ color, label, value }: { color: string; label: string; value: React.ReactNode }) {
  return (
    <div className="dashboard-tooltip-row">
      <span className="dashboard-tooltip-dot" style={{ background: color }} />
      <span className="dashboard-tooltip-label">{label}</span>
      <span className="dashboard-tooltip-value">{value}</span>
    </div>
  );
}

type TooltipDatum = {
  name?: string;
  value?: number | string;
  color?: string;
  xValue?: string;
  payload?: {
    name?: string;
    value?: number | string;
    color?: string;
    xValue?: string;
    percent?: number;
    fullDate?: string;
  };
};

function DonutTooltip({ active, payload }: { active?: boolean; payload?: TooltipDatum[] }) {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  if (!item) return null;
  const pct = typeof item.percent === "number" ? `${Math.round(item.percent)}%` : "";
  return (
    <div className="dashboard-tooltip">
      <TooltipRow
        color={item.color || "#64748b"}
        label={item.name || ""}
        value={pct ? `${item.value ?? 0} · ${pct}` : (item.value ?? 0)}
      />
    </div>
  );
}

function LineTooltip({ active, payload, label }: { active?: boolean; payload?: TooltipDatum[]; label?: string }) {
  if (!active || !payload?.length) return null;

  const first = payload[0];
  const title =
    first?.payload?.fullDate || first?.xValue || first?.payload?.xValue || label || "";
  const items = payload
    .map((p) => ({
      name: p?.payload?.name || p?.name || "Unknown",
      value: Number(p?.payload?.value ?? p?.value ?? 0),
      color: p?.payload?.color || p?.color || "#64748b",
    }))
    .sort((a, b) => b.value - a.value);
  const total = items.reduce((sum, item) => sum + item.value, 0);

  return (
    <div className="dashboard-tooltip">
      <p className="dashboard-tooltip-title">{title}</p>
      <div className="dashboard-tooltip-rows">
        {items.map((item, index) => (
          <TooltipRow key={`tooltip-${index}-${item.name}`} color={item.color} label={item.name} value={item.value} />
        ))}
      </div>
      {items.length > 1 && (
        <div className="dashboard-tooltip-total">
          <span>Total</span>
          <strong>{total}</strong>
        </div>
      )}
    </div>
  );
}

type DonutSlice = { key: string; name: string; value: number; color: string };

/** Rich legend list beside a donut — hover highlights the slice, click filters the table. */
function DonutLegendList({
  data,
  activeIndex,
  onHover,
  onSelect,
}: {
  data: DonutSlice[];
  activeIndex: number | null;
  onHover: (index: number | null) => void;
  onSelect: (key: string) => void;
}) {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  return (
    <ul className="chart-legend-list" onMouseLeave={() => onHover(null)}>
      {data.map((item, index) => {
        const pct = total > 0 ? Math.round((item.value / total) * 100) : 0;
        return (
          <li key={item.key}>
            <button
              type="button"
              className={`chart-legend-row${activeIndex === index ? " is-active" : ""}`}
              onMouseEnter={() => onHover(index)}
              onFocus={() => onHover(index)}
              onClick={() => onSelect(item.key)}
              title={item.name}
            >
              <span className="chart-legend-dot" style={{ background: item.color }} />
              <span className="chart-legend-name">{item.name}</span>
              <span className="chart-legend-bar" aria-hidden="true">
                <span style={{ width: `${pct}%`, background: item.color }} />
              </span>
              <span className="chart-legend-value">{item.value}</span>
              <span className="chart-legend-pct">{pct}%</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/*──────────────────────────────────────────────────────────────*/
//  Shared detail panel (desktop expanded row + mobile card)
/*──────────────────────────────────────────────────────────────*/

type WorkingHoursResult = ReturnType<typeof calculateWorkingHours>;

function StaffDetailPanel({
  staffName,
  record,
  selectedDate,
  workingHours,
  t,
  days,
  statusLabel,
}: {
  staffName: string;
  record?: AttendanceRecord;
  selectedDate: string;
  workingHours: WorkingHoursResult | null;
  t: (key: TranslationKey) => string;
  /** Period mode: one entry per working day, rendered as a compact list. */
  days?: DayAttendanceRow[];
  statusLabel?: (status: string) => string;
}) {
  if (days && days.length > 1) {
    return (
      <div className="dashboard-expand-panel dashboard-period-days">
        <p className="dashboard-expand-title">
          {t("dash.details")} — {staffName}
        </p>
        <ul className="dashboard-period-days-list">
          {days.map((day) => (
            <li key={day.date} className="dashboard-period-day">
              <span className="dashboard-period-day-date">{formatDateDisplay(day.date)}</span>
              <span className={`pill ${day.finalStatus !== "-" ? statusClass(day.finalStatus) : "pending"}`}>
                {statusLabel ? statusLabel(day.finalStatus) : day.finalStatus}
              </span>
              <span className="dashboard-period-day-times">
                {formatTime(day.record?.morningIn || day.record?.checkIn)} –{" "}
                {formatTime(day.record?.endOut || day.record?.checkOut)}
              </span>
              <span className="dashboard-period-day-hours">
                {day.workingHours && day.workingHours.isCountable
                  ? formatWorkingHours(day.workingHours.totalMinutes)
                  : "—"}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="dashboard-expand-panel">
      <p className="dashboard-expand-title">
        {t("dash.details")} — {staffName}
      </p>
      <div className="dashboard-expand-grid">
        <div className="dashboard-expand-item">
          <span className="dashboard-expand-label">{t("dash.date")}</span>
          <span className="dashboard-expand-value">{formatDateDisplay(record?.date || selectedDate)}</span>
        </div>
        <div className="dashboard-expand-item">
          <span className="dashboard-expand-label">{t("dash.morningCheckIn")}</span>
          <span className="dashboard-expand-value">{formatTime(record?.morningIn || record?.checkIn)}</span>
        </div>
        <div className="dashboard-expand-item">
          <span className="dashboard-expand-label">{t("dash.lunchCheckOut")}</span>
          <span className="dashboard-expand-value">{formatTime(record?.lunchOut)}</span>
        </div>
        <div className="dashboard-expand-item">
          <span className="dashboard-expand-label">{t("dash.afternoonCheckIn")}</span>
          <span className="dashboard-expand-value">{formatTime(record?.afternoonIn)}</span>
        </div>
        <div className="dashboard-expand-item">
          <span className="dashboard-expand-label">{t("dash.endCheckOut")}</span>
          <span className="dashboard-expand-value">{formatTime(record?.endOut || record?.checkOut)}</span>
        </div>
        <div className="dashboard-expand-item">
          <span className="dashboard-expand-label">{t("dash.workingHours")}</span>
          <span className="dashboard-expand-value">
            {workingHours && workingHours.isCountable
              ? formatWorkingHours(workingHours.totalMinutes)
              : "—"}
          </span>
        </div>
        <div className="dashboard-expand-item">
          <span className="dashboard-expand-label">{t("dash.lunchBreak")}</span>
          <span className="dashboard-expand-value">
            {workingHours && workingHours.isCountable
              ? formatWorkingHours(workingHours.lunchBreakMinutes)
              : "—"}
          </span>
        </div>
      </div>
      {workingHours && !workingHours.isCountable && (
        <p className="dashboard-expand-note">
          {t("dash.incomplete")} {workingHours.missingScans.join(", ")}
        </p>
      )}
      {record?.note && (
        <p className="dashboard-expand-note">
          {t("dash.note")} {record.note}
        </p>
      )}
    </div>
  );
}

/** One calculated day for a staff member inside the selected period. */
type DayAttendanceRow = {
  date: string;
  record?: AttendanceRecord;
  finalStatus: string;
  noteText: string;
  workingHours: WorkingHoursResult | null;
};

/**
 * One calculated attendance-table row — also the payload of the user-detail
 * dialog. In day mode the aggregates describe the single selected day; in
 * week/month mode they sum every working day of the period (`days`), and
 * `finalStatus` is the dominant status across those days.
 */
type StaffRow = {
  staff: StaffMember;
  record?: AttendanceRecord;
  finalStatus: string;
  noteText: string;
  workingHours: WorkingHoursResult | null;
  days: DayAttendanceRow[];
  presentDays: number;
  lateDays: number;
  earlyDays: number;
  absentDays: number;
  permissionDays: number;
  joinedEventDays: number;
  incompleteDays: number;
  completeDays: number;
  /** Days that count as worked — full days plus legitimate half days. */
  countableDays: number;
  /** Days worked as a half day (one complete session, e.g. 08:00-12:00). */
  halfDayDays: number;
  /** Summed requirement of the countable days (480 per full day, 240 per half day). */
  requiredWorkingMinutes: number;
  expectedDays: number;
  totalWorkingMinutes: number;
};

function formatInfoDate(value?: string | null): string | undefined {
  if (!value) return undefined;
  const iso = value.includes("T") ? value.slice(0, 10) : value;
  return formatDateDisplay(iso);
}

/**
 * Dialog shown when a user in the attendance table (desktop row, mobile card,
 * or stat drill-down list) is clicked: the user's profile information plus
 * their attendance detail for the selected date.
 */
function UserDetailDialog({
  detail,
  profile,
  selectedDate,
  t,
  statusLabel,
  onClose,
  onViewPhoto,
}: {
  detail: StaffRow;
  profile?: UserProfile;
  selectedDate: string;
  t: (key: TranslationKey) => string;
  statusLabel: (status: string) => string;
  onClose: () => void;
  onViewPhoto?: () => void;
}) {
  const { staff, record, finalStatus, noteText, workingHours } = detail;

  const employeeTypeLabel =
    staff.employeeType === "intern"
      ? t("staff.intern")
      : staff.employeeType === "probation"
        ? t("staff.probation")
        : t("staff.regular");

  const employmentStatusKey: Record<string, TranslationKey> = {
    active: "staff.statusActive",
    on_leave: "staff.statusOnLeave",
    suspended: "staff.statusSuspended",
    resigned: "staff.statusResigned",
    terminated: "staff.statusTerminated",
    retired: "staff.statusRetired",
  };
  const employmentStatusLabel = staff.employmentStatus
    ? employmentStatusKey[staff.employmentStatus]
      ? t(employmentStatusKey[staff.employmentStatus])
      : staff.employmentStatus
    : undefined;

  const genderKey: Record<string, TranslationKey> = {
    male: "staff.male",
    female: "staff.female",
    other: "staff.other",
  };
  const genderValue = staff.gender?.toLowerCase();
  const genderLabel = genderValue
    ? genderKey[genderValue]
      ? t(genderKey[genderValue])
      : staff.gender
    : undefined;

  const infoItems: { label: string; value?: string; wide?: boolean }[] = [
    { label: t("staff.role"), value: staff.role || profile?.position },
    { label: t("staff.position"), value: profile?.position },
    { label: t("dash.department"), value: staff.department },
    { label: t("staff.email"), value: staff.email || profile?.email },
    { label: t("staff.phone"), value: staff.phone || profile?.phone },
    { label: t("staff.gender"), value: genderLabel },
    { label: t("staff.dob"), value: formatInfoDate(staff.dateOfBirth || profile?.dateOfBirth) },
    { label: t("profile.employeeType"), value: employeeTypeLabel },
    { label: t("staff.employmentStatus"), value: employmentStatusLabel },
    { label: t("staff.joined"), value: formatInfoDate(staff.joinDate) },
    { label: t("staff.startDate"), value: formatInfoDate(staff.startDate) },
    { label: t("staff.endDate"), value: formatInfoDate(staff.endDate) },
    {
      label: t("dash.telegram"),
      value: staff.telegramConnected ? t("dash.telegramConnected") : t("dash.telegramNotConnected"),
    },
    {
      label: t("staff.permissionDaysLabel"),
      value:
        staff.permissionUsedDays !== undefined
          ? `${staff.permissionUsedDays} ${t("staff.daysPerYear")}`
          : undefined,
    },
    { label: t("staff.address"), value: staff.address || profile?.address, wide: true },
  ].filter((item) => Boolean(item.value?.trim()));

  return (
    <div
      className="user-detail-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`${t("dash.userDetails")} — ${staff.name}`}
    >
      <button
        className="user-detail-backdrop"
        type="button"
        onClick={onClose}
        aria-label={t("dash.close")}
      />
      <div className="user-detail-dialog">
        <div className="user-detail-head">
          {staff.photoUrl && onViewPhoto ? (
            <button
              type="button"
              className="user-detail-avatar-button"
              onClick={onViewPhoto}
              aria-label={`View ${staff.name} profile image`}
            >
              <Image
                className="avatar-photo user-detail-avatar"
                src={staff.photoUrl}
                alt={staff.name}
                width={56}
                height={56}
              />
            </button>
          ) : staff.photoUrl ? (
            <Image
              className="avatar-photo user-detail-avatar"
              src={staff.photoUrl}
              alt={staff.name}
              width={56}
              height={56}
            />
          ) : (
            <span className="avatar user-detail-avatar user-detail-avatar-initials">
              {getStaffInitials(staff.name)}
            </span>
          )}
          <div className="user-detail-head-copy">
            <p className="user-detail-eyebrow">{t("dash.userDetails")}</p>
            <h2 className="user-detail-title">{staff.name}</h2>
            <p className="user-detail-sub">
              {[staff.role, staff.department].filter(Boolean).join(" · ")}
            </p>
            <span
              className={`pill user-detail-status ${finalStatus !== "-" ? statusClass(finalStatus) : "pending"}`}
            >
              {statusLabel(finalStatus)}
            </span>
          </div>
          <button
            className="user-detail-close"
            type="button"
            onClick={onClose}
            aria-label={t("dash.close")}
          >
            <X size={20} />
          </button>
        </div>

        <div className="user-detail-body">
          <section className="user-detail-section" aria-label={t("dash.userInformation")}>
            <h3 className="user-detail-section-title">{t("dash.userInformation")}</h3>
            {infoItems.length > 0 ? (
              <div className="user-detail-grid">
                {infoItems.map((item) => (
                  <div
                    key={item.label}
                    className={`user-detail-item${item.wide ? " is-wide" : ""}`}
                  >
                    <span className="user-detail-label">{item.label}</span>
                    <span className="user-detail-value">{item.value}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="user-detail-empty">{t("dash.noUserInfo")}</p>
            )}
            {profile?.bio && <p className="dashboard-expand-note">{profile.bio}</p>}
          </section>

          <section className="user-detail-section" aria-label={t("dash.attendanceDetails")}>
            <h3 className="user-detail-section-title">{t("dash.attendanceDetails")}</h3>
            <StaffDetailPanel
              staffName={staff.name}
              record={record}
              selectedDate={selectedDate}
              workingHours={workingHours}
              t={t}
              days={detail.days}
              statusLabel={statusLabel}
            />
            {record?.morningIn && isLate(record.morningIn) && (
              <p className="alert-inline dashboard-late-note user-detail-late-note">
                {t("dash.late")} {getLateMinutes(record.morningIn)} {t("dash.min")}
              </p>
            )}
            {noteText && noteText !== record?.note && (
              <p className="dashboard-expand-note">
                {t("dash.note")} {noteText}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function DashboardEmptyState({ message }: { message: string }) {
  return (
    <div className="dashboard-empty-state">
      <span className="dashboard-empty-state-icon" aria-hidden="true">
        <Search size={18} />
      </span>
      <p>{message}</p>
    </div>
  );
}

/*──────────────────────────────────────────────────────────────*/
//  Main Dashboard Component
/*──────────────────────────────────────────────────────────────*/

export default function Dashboard({ snapshot }: { snapshot: AttendanceSnapshot }) {
  const { refresh, loading, snapshotScope } = useSession();
  const { t } = useLanguage();
  const statusLabel = (status: string) =>
    STATUS_META[status] ? t(STATUS_META[status].labelKey) : status;
  const [activeTime, setActiveTime] = useState(phnomPenhNow());
  const [selectedDate, setSelectedDate] = useState(todayIso());
  // Period filter: "day" keeps the original single-day dashboard; "week" and
  // "month" aggregate every working day of the period containing the anchor date.
  const [periodMode, setPeriodMode] = useState<PeriodMode>("day");
  const fullFetchRequestedRef = useRef(false);
  const [filterStatus, setFilterStatus] = useState<string | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState<string | null>(null);
  const [departments, setDepartments] = useState<string[]>([]);
  const [roleFilter, setRoleFilter] = useState<string | null>(null);
  const [roles, setRoles] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  // Filter the table by the user's computed working hours for the selected day.
  // "all" = no filter, "full" = a complete 8h+ day, "under" = complete but < 8h,
  // "incomplete" = missing one or more scans (working hours not counted).
  const [workingHoursFilter, setWorkingHoursFilter] = useState<"all" | "full" | "under" | "incomplete">("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedUser, setSelectedUser] = useState<StaffRow | null>(null);
  const [profileImage, setProfileImage] = useState<{ src: string; name: string; role: string } | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [departmentDropdownOpen, setDepartmentDropdownOpen] = useState(false);
  const [roleDropdownOpen, setRoleDropdownOpen] = useState(false);
  const [workingHoursDropdownOpen, setWorkingHoursDropdownOpen] = useState(false);
  const [selectedStat, setSelectedStat] = useState<"present" | "late" | "absent" | "rate" | null>(null);
  // Chart interactions: toggle trend series from the legend, highlight donut slices on hover.
  const [hiddenTrendSeries, setHiddenTrendSeries] = useState<Set<string>>(new Set());
  const [activeOverviewIndex, setActiveOverviewIndex] = useState<number | null>(null);
  const [activeDistributionIndex, setActiveDistributionIndex] = useState<number | null>(null);
  const ROWS_PER_PAGE = 10;

  const isToday = selectedDate === todayIso();
  const isPeriodMode = periodMode !== "day";

  const periodRange = useMemo(
    () => getPeriodRange(selectedDate, periodMode),
    [selectedDate, periodMode]
  );
  const periodWorkingDates = useMemo(
    () => getPeriodWorkingDates(periodRange.dates, periodMode),
    [periodRange.dates, periodMode]
  );
  const periodLabel = formatPeriodLabel(periodRange.start, periodRange.end, periodMode);
  const exportBaseName =
    periodMode === "day"
      ? `attendance-dashboard-${selectedDate}`
      : `attendance-dashboard-${periodRange.start}-to-${periodRange.end}`;

  function movePeriod(delta: number) {
    const anchor = parseIsoDate(selectedDate);
    let next: Date;
    if (periodMode === "week") {
      next = new Date(anchor);
      next.setDate(next.getDate() + delta * 7);
    } else if (periodMode === "month") {
      next = new Date(anchor.getFullYear(), anchor.getMonth() + delta, 1);
    } else {
      next = new Date(anchor);
      next.setDate(next.getDate() + delta);
    }
    setSelectedDate(toIsoDate(next));
    setCurrentPage(1);
  }

  // The startup snapshot only covers the current month, so a week/month
  // period starting earlier needs the full dataset (fetched once, guarded).
  useEffect(() => {
    if (periodMode === "day" || snapshotScope === "full" || fullFetchRequestedRef.current) return;
    const startupStart = `${todayIso().slice(0, 7)}-01`;
    if (periodRange.start >= startupStart) return;
    fullFetchRequestedRef.current = true;
    void refresh({ scope: "full" }).catch(() => {});
  }, [periodMode, periodRange.start, snapshotScope, refresh]);

  useEffect(() => {
    setLastUpdated(new Date());
  }, [snapshot]);

  async function handleRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      // Always pull the full dataset on a manual refresh so records outside the
      // startup window (e.g. older months) are included, not just the cached scope.
      await refresh({ scope: "full" });
      setLastUpdated(new Date());
    } catch {
      // refresh errors are handled by session context
    } finally {
      setRefreshing(false);
    }
  }

  /*──────────────────────────────────────────*/
  //  Export (same flow as attendance-history page)
  /*──────────────────────────────────────────*/

  const exportHeaders = isPeriodMode
    ? [
        t("dash.employee"),
        t("dash.department"),
        t("dash.role"),
        t("dash.present"),
        t("dash.late"),
        t("dash.absent"),
        t("dash.permission"),
        t("dash.workingHours"),
      ]
    : [
        t("dash.employee"),
        t("dash.department"),
        t("dash.role"),
        t("dash.checkIn"),
        t("dash.lunchOut"),
        t("dash.afternoonIn"),
        t("dash.checkOut"),
        t("dash.workingHours"),
      ];

  function buildExportRows(): ExportRow[] {
    if (isPeriodMode) {
      return visibleStaffRows.map((row) => [
        row.staff.name,
        row.staff.department || "-",
        row.staff.role || "-",
        row.presentDays,
        row.lateDays,
        row.absentDays,
        row.permissionDays,
        row.totalWorkingMinutes > 0 ? formatWorkingHours(row.totalWorkingMinutes) : "-",
      ]);
    }
    return visibleStaffRows.map(({ staff, record, workingHours }) => [
      staff.name,
      staff.department || "-",
      staff.role || "-",
      formatTime(record?.morningIn || record?.checkIn),
      formatTime(record?.lunchOut),
      formatTime(record?.afternoonIn),
      formatTime(record?.endOut || record?.checkOut),
      workingHours && workingHours.isCountable
        ? formatWorkingHours(workingHours.totalMinutes)
        : "-",
    ]);
  }

  /**
   * Clean, modern CSV/Excel matrix for the dashboard table (see
   * `buildModernCsvMatrix`): branded title, one `Label: Value` meta line per
   * row, then a pure rectangular table — No., empty (not "-") for missing
   * scans, no Note column — followed by a Label/Value summary.
   * The PDF export keeps using `buildExportRows` above.
   */
  function buildDashboardCsvSpec() {
    const generatedAt = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Phnom_Penh",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date());

    const totalWorkingMinutes = visibleStaffRows.reduce(
      (sum, { workingHours }) => sum + (workingHours?.isCountable ? workingHours.totalMinutes : 0),
      0
    );
    const countStatus = (statuses: string[]) =>
      visibleStaffRows.filter((row) => statuses.includes(row.finalStatus)).length;

    const scan = (value?: string | null) => (value ? formatTime(value) : "");

    return {
      title: "Attendance System",
      subtitle: t("dash.title"),
      meta: [
        { label: t("dash.date"), value: periodLabel },
        { label: t("dash.department"), value: departmentFilter || t("dash.allDepartments") },
        { label: t("dash.staff"), value: String(visibleStaffRows.length) },
        { label: t("dash.generated"), value: generatedAt },
      ],
      // No Date or Note column: the period is in the title/meta block and
      // notes stay in the on-screen detail panel, so the table is 9 columns
      // and fits one Letter/A4 page wide at Excel's default column widths.
      // Period mode swaps the four scan columns for per-status day counts.
      headers: isPeriodMode
        ? [
            "No.",
            t("dash.employee"),
            t("dash.department"),
            t("dash.present"),
            t("dash.late"),
            t("dash.absent"),
            t("dash.permission"),
            t("dash.workingHours"),
          ]
        : [
            "No.",
            t("dash.employee"),
            t("dash.department"),
            t("dash.checkIn"),
            t("dash.lunchOut"),
            t("dash.afternoonIn"),
            t("dash.checkOut"),
            t("dash.workingHours"),
          ],
      rows: isPeriodMode
        ? visibleStaffRows.map((row, index) => [
            index + 1,
            row.staff.name,
            row.staff.department || "",
            row.presentDays,
            row.lateDays,
            row.absentDays,
            row.permissionDays,
            row.totalWorkingMinutes > 0 ? formatWorkingHours(row.totalWorkingMinutes) : "",
          ])
        : visibleStaffRows.map(({ staff, record, workingHours }, index) => [
            index + 1,
            staff.name,
            staff.department || "",
            scan(record?.morningIn || record?.checkIn),
            scan(record?.lunchOut),
            scan(record?.afternoonIn),
            scan(record?.endOut || record?.checkOut),
            workingHours?.isCountable ? formatWorkingHours(workingHours.totalMinutes) : "",
          ]),
      summary: [
        { label: `Total ${t("dash.staff")}`, value: visibleStaffRows.length },
        // Period mode counts are staff-days; day mode counts staff.
        { label: t("dash.present"), value: isPeriodMode ? counts.present : countStatus(["present", "joined_event", "incomplete"]) },
        { label: t("dash.late"), value: isPeriodMode ? counts.late : countStatus(["late"]) },
        { label: t("dash.absent"), value: isPeriodMode ? counts.absent : countStatus(["absent"]) },
        { label: t("dash.permission"), value: isPeriodMode ? counts.permission : countStatus(["permission"]) },
        { label: `Total ${t("dash.workingHours")}`, value: formatWorkingHours(totalWorkingMinutes) },
      ],
      footer: `Generated by Attendance System · ${generatedAt}`,
    };
  }

  function buildDashboardExportMatrix(): ExportRow[] {
    return buildModernCsvMatrix(buildDashboardCsvSpec());
  }

  function exportDashboardCsv() {
    const filename = `${exportBaseName}.csv`;
    downloadModernCsv(filename, buildDashboardCsvSpec());
  }

  function exportDashboardExcel() {
    const filename = `${exportBaseName}.xlsx`;
    void downloadExcel(filename, t("dash.title"), buildDashboardExportMatrix());
  }

  function exportDashboardPdf() {
    const generatedAt = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Phnom_Penh",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date());

    // Totals row: sum the numeric working-hour column, label the rest.
    const totalWorkingMinutes = visibleStaffRows.reduce(
      (sum, { workingHours }) => sum + (workingHours?.isCountable ? workingHours.totalMinutes : 0),
      0
    );
    const totalsRow: ExportRow = isPeriodMode
      ? [
          "TOTAL",
          "",
          counts.present,
          counts.late,
          counts.absent,
          counts.permission,
          formatWorkingHours(totalWorkingMinutes),
        ]
      : [
          "TOTAL",
          "",
          "",
          "",
          "",
          "",
          formatWorkingHours(totalWorkingMinutes),
        ];

    printStyledTablePdf({
      filename: `${exportBaseName}.pdf`,
      kicker: t("dash.eyebrow"),
      title: t("dash.title"),
      subtitle: `${periodLabel} · ${visibleStaffRows.length} ${t("dash.staff")}`,
      meta: [
        { label: t("dash.date"), value: periodLabel },
        { label: t("dash.department"), value: departmentFilter || t("dash.allDepartments") },
        { label: t("dash.staff"), value: String(visibleStaffRows.length) },
        { label: t("dash.generated"), value: generatedAt },
      ],
      metrics: [
        { label: t("dash.present"), value: counts.present },
        { label: t("dash.late"), value: counts.late },
        { label: t("dash.absent"), value: counts.absent },
        { label: t("dash.permission"), value: counts.permission },
        { label: t("dash.statRate"), value: `${attendanceRate}%` },
        { label: t("dash.workingHours"), value: formatWorkingHours(totalWorkingMinutes) },
      ],
      headers: exportHeaders,
      rows: buildExportRows(),
      totals: totalsRow,
      numericColumns: isPeriodMode ? [2, 3, 4, 5, 6] : [6],
    });
  }

  type ExportFormat = "csv" | "excel" | "pdf";

  function handleExport(format: ExportFormat) {
    setExportMenuOpen(false);
    if (format === "csv") exportDashboardCsv();
    else if (format === "excel") exportDashboardExcel();
    else exportDashboardPdf();
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setActiveTime(phnomPenhNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Reset pagination whenever the selected date or department changes so the
  // table doesn't stay on an out-of-range page (e.g. page 3 of the previous
  // filter) and show an empty body.
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedDate, periodMode, departmentFilter, roleFilter, workingHoursFilter]);

  // Close custom dropdowns when clicking outside
  useEffect(() => {
    function handleDocumentClick(event: MouseEvent) {
      const target = event.target as Node;
      if (!target) return;
      const isInsideFilterBar = document
        .querySelector(".dashboard-filter-bar")
        ?.contains(target);
      if (!isInsideFilterBar) {
        setDepartmentDropdownOpen(false);
        setRoleDropdownOpen(false);
        setWorkingHoursDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleDocumentClick);
    return () => document.removeEventListener("mousedown", handleDocumentClick);
  }, [departmentDropdownOpen, roleDropdownOpen, workingHoursDropdownOpen]);

  // Close the user-detail dialog with Escape and lock body scroll while open.
  useEffect(() => {
    if (!selectedUser) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSelectedUser(null);
    }
    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [selectedUser]);

  /*──────────────────────────────────────────*/
  //  Derived data
  /*──────────────────────────────────────────*/

  // Load departments live from the Department table so the filter always
  // reflects the current set of departments, even ones without any staff
  // (or attendance records) in the cached snapshot.
  useEffect(() => {
    let active = true;
    fetch("/api/v1/departments", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { departments: [] }))
      .then((data) => {
        if (!active || !Array.isArray(data.departments)) return;
        const names = data.departments
          .map((dept: { name?: string }) => dept?.name)
          .filter((name: string | undefined): name is string => Boolean(name))
          .sort((a: string, b: string) => a.localeCompare(b));
        setDepartments(names);
      })
      .catch(() => {
        // Fall back to departments present in the snapshot on network errors.
        if (!active) return;
        const deptSet = new Set(snapshot.staff.map((s) => s.department).filter(Boolean));
        setDepartments(Array.from(deptSet).sort());
      });
    return () => {
      active = false;
    };
  }, [snapshot.staff]);

  // Load roles live from staff snapshot so the role filter reflects current roles
  useEffect(() => {
    let active = true;
    const roleSet = new Set(snapshot.staff.map((s) => s.role).filter(Boolean));
    if (!active) return;
    setRoles(Array.from(roleSet).sort());
    return () => {
      active = false;
    };
  }, [snapshot.staff]);

  // Filter staff by department, role, and search
  const filteredStaff = useMemo(() => {
    return snapshot.staff.filter((staff) => {
      if (departmentFilter && staff.department !== departmentFilter) return false;
      if (roleFilter && staff.role !== roleFilter) return false;
      if (searchQuery && !staff.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
      return true;
    });
  }, [snapshot.staff, departmentFilter, roleFilter, searchQuery]);

  // Build calculated rows for the selected period. Each staff member gets one
  // calculated entry per working day (`days`); the row aggregates those days
  // (status day-counts + summed working minutes). In day mode the period is
  // the single selected date, so the aggregates describe that day exactly as
  // before.
  const staffCalculatedRows = useMemo(() => {
    return filteredStaff.map((staff) => {
      const days: DayAttendanceRow[] = periodWorkingDates.map((date) => {
        const record = snapshot.records.find((r) => r.staffId === staff.id && r.date === date);

        const hasPermission = snapshot.permissions?.some(
          (p) => p.staffId === staff.id && p.status === "approved" && date >= p.fromDate && date <= (p.toDate || p.fromDate)
        );

        let finalStatus = record?.status || "-";
        let noteText = record?.note || "No scan yet";

        if (finalStatus !== "late" && record?.checkOut) {
          const endMins = minutesFromTime(WORK_RULES.end);
          const outMins = minutesFromTime(record.checkOut);
          if (outMins < endMins) {
            finalStatus = "early";
          }
        }

        // Only treat the day as absent when there is no check-in AND the record is
        // not an in-progress "incomplete" day. An incomplete record means the
        // employee has already started their day (e.g. morning check-in done), so
        // it must never be overridden to "absent". A "joined event" / half-day
        // record is an excused working day and must likewise never become absent.
        const isExcusedStatus =
          record?.status === "joined_event" || record?.status === "half_day";
        if (!record?.checkIn && record?.status !== "incomplete" && !isExcusedStatus) {
          if (hasPermission) {
            finalStatus = "permission";
            noteText = "Approved Leave";
          } else if (shouldCountAbsenceForDate(staff, snapshot.records, date)) {
            finalStatus = "absent";
            noteText = "No check-in";
          }
        }

        // Approved leave (any type) excuses the day — never count working hours.
        const workingHours = (record && !hasPermission) ? calculateWorkingHours(record as AttendanceRecord) : null;

        return { date, record, finalStatus, noteText, workingHours };
      });

      const countDays = (predicate: (day: DayAttendanceRow) => boolean) => days.filter(predicate).length;
      const presentDays = countDays((d) => ["present", "joined_event", "incomplete"].includes(d.finalStatus));
      const lateDays = countDays((d) => d.finalStatus === "late");
      const earlyDays = countDays((d) => d.finalStatus === "early");
      const absentDays = countDays((d) => d.finalStatus === "absent");
      const permissionDays = countDays((d) => d.finalStatus === "permission");
      const joinedEventDays = countDays((d) => d.finalStatus === "joined_event");
      const incompleteDays = countDays((d) => !!d.workingHours && !d.workingHours.isCountable);
      const completeDays = countDays((d) => !!d.workingHours?.isComplete);
      const countableDays = countDays((d) => !!d.workingHours?.isCountable);
      const halfDayDays = countDays((d) => !!d.workingHours?.isHalfDay);
      const totalWorkingMinutes = days.reduce(
        (sum, d) => sum + (d.workingHours?.isCountable ? d.workingHours.totalMinutes : 0),
        0
      );
      const requiredWorkingMinutes = days.reduce(
        (sum, d) => sum + (d.workingHours?.isCountable ? d.workingHours.requiredWorkMinutes : 0),
        0
      );
      const expectedDays =
        periodMode === "day"
          ? 1
          : days.filter((d) => shouldCountAbsenceForDate(staff, snapshot.records, d.date)).length;

      // Dominant status across the period (the pill shown in period mode).
      const dominantStatus = (() => {
        if (periodMode === "day") return days[0]?.finalStatus ?? "-";
        const buckets = [
          ["present", presentDays],
          ["late", lateDays],
          ["early", earlyDays],
          ["permission", permissionDays],
          ["absent", absentDays],
        ] as [string, number][];
        buckets.sort((a, b) => b[1] - a[1]);
        return buckets[0][1] > 0 ? buckets[0][0] : "-";
      })();

      const anchorDay = days.find((d) => d.date === selectedDate) ?? days[days.length - 1];

      // Day mode keeps the single-day result; period mode exposes the summed
      // working hours so existing consumers (exports, detail panel) keep working.
      const workingHours: WorkingHoursResult | null =
        periodMode === "day"
          ? (anchorDay?.workingHours ?? null)
          : countableDays > 0
            ? {
                totalHours: totalWorkingMinutes / 60,
                totalMinutes: totalWorkingMinutes,
                morningHours: days.reduce((s, d) => s + (d.workingHours?.isCountable ? d.workingHours.morningHours : 0), 0),
                afternoonHours: days.reduce((s, d) => s + (d.workingHours?.isCountable ? d.workingHours.afternoonHours : 0), 0),
                lunchBreakMinutes: days.reduce((s, d) => s + (d.workingHours?.isCountable ? d.workingHours.lunchBreakMinutes : 0), 0),
                isComplete: true,
                isHalfDay: halfDayDays > 0 && halfDayDays === countableDays,
                isCountable: true,
                requiredWorkMinutes: requiredWorkingMinutes,
                missingScans: incompleteDays > 0 ? [`${incompleteDays} incomplete day(s)`] : [],
                hasNegative: false,
                message: "",
              }
            : null;

      return {
        staff,
        record: anchorDay?.record,
        finalStatus: dominantStatus,
        noteText: anchorDay?.noteText ?? "No scan yet",
        workingHours,
        days,
        presentDays,
        lateDays,
        earlyDays,
        absentDays,
        permissionDays,
        joinedEventDays,
        incompleteDays,
        completeDays,
        countableDays,
        halfDayDays,
        requiredWorkingMinutes,
        expectedDays,
        totalWorkingMinutes,
      };
    });
  }, [filteredStaff, snapshot.records, snapshot.permissions, periodWorkingDates, periodMode, selectedDate]);

  /*──────────────────────────────────────────*/
  //  Counts for stat cards (4.1)
  /*──────────────────────────────────────────*/

  // Counts are staff-days: in day mode each staff member contributes at most
  // one day (identical to the previous per-staff counts); in week/month mode
  // every working day of the period contributes. "incomplete" (checked in, day
  // still in progress) counts as present so a staff member who checked in is
  // not left out of the present/attended total.
  const sumDays = (pick: (row: StaffRow) => number) => staffCalculatedRows.reduce((sum, row) => sum + pick(row), 0);
  const counts = {
    present: sumDays((row) => row.presentDays),
    late: sumDays((row) => row.lateDays),
    early: sumDays((row) => row.earlyDays),
    absent: sumDays((row) => row.absentDays),
    permission: sumDays((row) => row.permissionDays),
    joined_event: sumDays((row) => row.joinedEventDays),
    none: staffCalculatedRows.filter(
      (row) => row.presentDays + row.lateDays + row.earlyDays + row.absentDays + row.permissionDays === 0
    ).length,
  };

  const totalStaff = staffCalculatedRows.length;
  const checkedIn = counts.present + counts.late + counts.early;
  // Attendance Rate = Checked-in / Expected × 100. Day mode keeps the original
  // headcount denominator; period mode uses expected staff-days (working days
  // on/after each staff member's absence-counting start).
  const expectedEmployees = isPeriodMode ? sumDays((row) => row.expectedDays) : totalStaff;
  const attendanceRate = expectedEmployees > 0 ? Math.round((checkedIn / expectedEmployees) * 100) : 0;

  /*──────────────────────────────────────────*/
  //  Chart data (4.2)
  /*──────────────────────────────────────────*/

  // Attendance Overview: stacked bar chart with groups — one bar per
  // department (the group), stacked by attendance status for the selected
  // date. Buckets are mutually exclusive so each bar sums to the number of
  // staff in that department with a status (pending "-" rows are excluded):
  // "present" folds in incomplete/early-out staff, who did attend that day.
  const overviewSeries: { key: string; labelKey: TranslationKey; color: string }[] = [
    { key: "present", labelKey: "dash.present", color: "#10b981" },
    { key: "absent", labelKey: "dash.absent", color: "#f43f5e" },
    { key: "late", labelKey: "dash.late", color: "#f59e0b" },
    { key: "permission", labelKey: "dash.permission", color: "#8b5cf6" },
    { key: "joined_event", labelKey: "dash.joinedEvent", color: "#0ea5e9" },
  ];
  const overviewChartData = (() => {
    const byDepartment = new Map<string, Record<string, number>>();
    for (const row of staffCalculatedRows) {
      const department = row.staff.department?.trim() || "-";
      const bucket = byDepartment.get(department) ?? {
        present: 0, absent: 0, late: 0, permission: 0, joined_event: 0,
      };
      // One contribution per staff-day: in day mode this is the single selected
      // day; in week/month mode every working day of the period counts.
      for (const day of row.days) {
        if (day.finalStatus === "present" || day.finalStatus === "incomplete" || day.finalStatus === "early") {
          bucket.present += 1;
        } else if (day.finalStatus === "absent") {
          bucket.absent += 1;
        } else if (day.finalStatus === "late") {
          bucket.late += 1;
        } else if (day.finalStatus === "permission") {
          bucket.permission += 1;
        } else if (day.finalStatus === "joined_event") {
          bucket.joined_event += 1;
        }
      }
      byDepartment.set(department, bucket);
    }
    return Array.from(byDepartment.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([department, bucket]) => ({ department, ...bucket }));
  })();
  // Legend totals across all groups (same shape as the donut slices before).
  const overviewLegendData: DonutSlice[] = overviewSeries
    .map((series) => ({
      key: series.key,
      name: t(series.labelKey),
      value: overviewChartData.reduce((sum, row) => sum + (row[series.key] ?? 0), 0),
      color: series.color,
    }))
    .filter((item) => item.value > 0);
  const activeOverviewKey =
    activeOverviewIndex !== null ? overviewLegendData[activeOverviewIndex]?.key : undefined;

  // Attendance Trend: last 7 working days. Saturday/Sunday are days off
  // (see WORK_RULES.dayOff), so they are neither counted nor displayed:
  // walk backwards from the selected date, skipping weekends, until
  // 7 working days are collected, then restore chronological order.
  const trendData = useMemo(() => {
    // Day mode keeps the trailing 7-working-days trend; week/month mode plots
    // one point per working day inside the selected period instead.
    let workingDates: string[];
    if (periodMode === "day") {
      workingDates = [];
      let cursor = selectedDate;
      // Guard bounds the walk (7 working days need at most 11 calendar days).
      for (let guard = 0; workingDates.length < 7 && guard < 30; guard++) {
        const weekday = parseIsoDate(cursor).getDay();
        if (weekday !== 0 && weekday !== 6) workingDates.push(cursor);
        cursor = addDays(cursor, -1);
      }
      workingDates.reverse();
    } else {
      workingDates = periodWorkingDates;
    }
    return workingDates.map((date) => {
      const dateRecords = snapshot.records.filter((record) => record.date === date);
      const approvedPermissions = snapshot.permissions.filter(
        (permission) => permission.status === "approved" && date >= permission.fromDate && date <= (permission.toDate || permission.fromDate)
      );

      const presentCount = dateRecords.filter((record) => !!record.checkIn).length;
      const lateCount = dateRecords.filter(
        (record) => record.status === "late" || record.note?.startsWith("Late") || record.note?.startsWith("in-Late")
      ).length;
      const absentCount = dateRecords.filter((record) => record.status === "absent").length;
      const joinedEventCount = dateRecords.filter((record) => record.status === "joined_event").length;

      const parsed = parseIsoDate(date);
      return {
        date:
          periodMode === "month"
            ? String(parsed.getDate())
            : new Intl.DateTimeFormat("en-GB", { weekday: "short" }).format(parsed),
        fullDate: new Intl.DateTimeFormat("en-GB", {
          weekday: "short",
          day: "numeric",
          month: "short",
        }).format(parsed),
        Present: presentCount,
        Late: lateCount,
        Absent: absentCount,
        Permission: approvedPermissions.length,
        "Joined Event": joinedEventCount,
      };
    });
  }, [selectedDate, periodMode, periodWorkingDates, snapshot.permissions, snapshot.records]);

  const trendSeries: { key: string; labelKey: TranslationKey; color: string }[] = [
    { key: "Present", labelKey: "dash.present", color: "#10b981" },
    { key: "Late", labelKey: "dash.late", color: "#f59e0b" },
    { key: "Absent", labelKey: "dash.absent", color: "#f43f5e" },
    { key: "Permission", labelKey: "dash.permission", color: "#8b5cf6" },
    { key: "Joined Event", labelKey: "dash.joinedEvent", color: "#0ea5e9" },
  ];

  // Attendance Distribution: percentage of Present, Absent, Late, On Leave
  const distributionChartData: DonutSlice[] = [
    { key: "present", name: t("dash.present"), value: counts.present, color: "#10b981" },
    { key: "absent", name: t("dash.absent"), value: counts.absent, color: "#f43f5e" },
    { key: "late", name: t("dash.late"), value: counts.late, color: "#f59e0b" },
    { key: "permission", name: t("dash.permission"), value: counts.permission, color: "#8b5cf6" },
    { key: "joined_event", name: t("dash.joinedEvent"), value: counts.joined_event, color: "#0ea5e9" },
  ].filter((item) => item.value > 0);
  const distributionTotal = distributionChartData.reduce((sum, item) => sum + item.value, 0);
  const distributionWithPct = distributionChartData.map((item) => ({
    ...item,
    percent: distributionTotal > 0 ? (item.value / distributionTotal) * 100 : 0,
  }));

  const toggleTrendSeries = (key: string) =>
    setHiddenTrendSeries((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const selectDonutSlice = (key: string) => {
    setFilterStatus(key);
    setCurrentPage(1);
  };

  /*──────────────────────────────────────────*/
  //  Table data with filtering, sorting, pagination (4.3)
  /*──────────────────────────────────────────*/

  const visibleStaffRows = useMemo(() => {
    return staffCalculatedRows.filter((row) => {
      const { finalStatus, workingHours } = row;
      if (isPeriodMode) {
        // Period mode: a chip matches when the staff member has at least one
        // day with that status inside the period.
        if (filterStatus === "present" && row.presentDays === 0) return false;
        if (filterStatus === "late" && row.lateDays === 0) return false;
        if (filterStatus === "absent" && row.absentDays === 0) return false;
        if (filterStatus === "early" && row.earlyDays === 0) return false;
        if (filterStatus === "permission" && row.permissionDays === 0) return false;
        if (filterStatus === "joined_event" && row.joinedEventDays === 0) return false;
        if (
          filterStatus === "none" &&
          row.presentDays + row.lateDays + row.earlyDays + row.absentDays + row.permissionDays > 0
        ) {
          return false;
        }

        // Working-hours filter over the period: "full"/"under" compare the
        // summed worked minutes against the summed requirement of the countable
        // days (480 per full day, 240 per half day); "incomplete" matches any
        // day that does not count as worked.
        if (workingHoursFilter === "full") {
          return row.countableDays > 0 && row.totalWorkingMinutes >= row.requiredWorkingMinutes;
        }
        if (workingHoursFilter === "under") {
          return row.countableDays > 0 && row.totalWorkingMinutes < row.requiredWorkingMinutes;
        }
        if (workingHoursFilter === "incomplete") {
          return row.incompleteDays > 0;
        }
        return true;
      }

      // Status chip filter first (day mode).
      if (filterStatus === "present") {
        if (!["present", "joined_event", "incomplete"].includes(finalStatus)) return false;
      } else if (filterStatus === "late") {
        if (finalStatus !== "late") return false;
      } else if (filterStatus === "absent") {
        if (finalStatus !== "absent") return false;
      } else if (filterStatus === "early") {
        if (finalStatus !== "early") return false;
      } else if (filterStatus === "permission") {
        if (finalStatus !== "permission") return false;
      } else if (filterStatus === "joined_event") {
        if (finalStatus !== "joined_event") return false;
      } else if (filterStatus === "none") {
        if (finalStatus !== "-") return false;
      }

      // Working-hours filter. A half day is countable and its requirement is
      // 4h, so a completed 08:00-12:00 day counts as "full" for that day.
      const minutes = workingHours?.totalMinutes ?? 0;
      const requiredMinutes = workingHours?.requiredWorkMinutes ?? 480;
      if (workingHoursFilter === "full") {
        return !!workingHours?.isCountable && minutes >= requiredMinutes;
      }
      if (workingHoursFilter === "under") {
        return !!workingHours?.isCountable && minutes < requiredMinutes;
      }
      if (workingHoursFilter === "incomplete") {
        return !!workingHours && !workingHours.isCountable;
      }
      return true;
    });
  }, [staffCalculatedRows, filterStatus, workingHoursFilter, isPeriodMode]);

  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * ROWS_PER_PAGE;
    const end = start + ROWS_PER_PAGE;
    return visibleStaffRows.slice(start, end);
  }, [visibleStaffRows, currentPage]);

  const totalPages = Math.max(1, Math.ceil(visibleStaffRows.length / ROWS_PER_PAGE));

  /*──────────────────────────────────────────*/
  //  Stat card drill-down (click a card to see its users)
  /*──────────────────────────────────────────*/

  const statDetailRows = useMemo(() => {
    if (!selectedStat) return [];
    if (isPeriodMode) {
      if (selectedStat === "present") return staffCalculatedRows.filter((row) => row.presentDays > 0);
      if (selectedStat === "late") return staffCalculatedRows.filter((row) => row.lateDays > 0);
      if (selectedStat === "absent") return staffCalculatedRows.filter((row) => row.absentDays > 0);
      // rate → everyone who checked in at least once in the period
      return staffCalculatedRows.filter((row) => row.presentDays + row.lateDays + row.earlyDays > 0);
    }
    if (selectedStat === "present") {
      return staffCalculatedRows.filter((row) =>
        ["present", "joined_event", "incomplete"].includes(row.finalStatus)
      );
    }
    if (selectedStat === "late") {
      return staffCalculatedRows.filter((row) => row.finalStatus === "late");
    }
    if (selectedStat === "absent") {
      return staffCalculatedRows.filter((row) => row.finalStatus === "absent");
    }
    // rate → everyone who checked in (present, late, early, joined event, incomplete)
    return staffCalculatedRows.filter((row) =>
      ["present", "joined_event", "incomplete", "late", "early"].includes(row.finalStatus)
    );
  }, [selectedStat, staffCalculatedRows, isPeriodMode]);

  // Profile (position/bio/contact fallback) for the user-detail dialog,
  // resolved via the app user linked to this staff record.
  const selectedUserProfile = useMemo(() => {
    if (!selectedUser) return undefined;
    const appUser = snapshot.users.find((u) => u.staffId === selectedUser.staff.id);
    return snapshot.profiles.find(
      (p) => p.userId === appUser?.id || p.userId === selectedUser.staff.id
    );
  }, [selectedUser, snapshot.users, snapshot.profiles]);

  const selectedStatLabel =
    selectedStat === "present"
      ? t("dash.present")
      : selectedStat === "late"
        ? t("dash.late")
        : selectedStat === "absent"
          ? t("dash.absent")
          : t("dash.statRate");

  /*──────────────────────────────────────────*/
  //  Render
  /*──────────────────────────────────────────*/

  return (
    <section className="dashboard-page">
      {/* Header */}
      <header className="page-header">
        <div className="dashboard-header-copy">
          <p className="eyebrow">{t("dash.eyebrow")}</p>
          <h1 className="page-title">{t("dash.title")}</h1>
          <p className="page-subtitle">
            <CalendarDays size={14} aria-hidden="true" />
            {periodLabel} · {t("dash.subtitle")}
          </p>
        </div>
        <div className="dashboard-header-meta">
          <div className="metric-chip dashboard-clock-chip">
            <span className="metric-value" style={{ color: "var(--ink)" }}>{activeTime}</span>
            <p className="muted" style={{ color: "var(--ink)" }}>{t("dash.phnomPenhTime")}</p>
          </div>
          <div className="metric-chip dashboard-live-chip">
            <span className="dashboard-live-row" style={{ color: "var(--ink)" }}>
              <span className="dashboard-live-dot" aria-hidden="true" />
              {loading || refreshing ? t("dash.updating") : t("dash.liveData")}
              <button
                type="button"
                className="dashboard-sync-refresh"
                onClick={handleRefresh}
                disabled={loading || refreshing}
                aria-label={t("dash.refresh")}
              >
                <RefreshCw size={14} className={refreshing ? "is-spinning" : undefined} />
              </button>
            </span>
            <p className="muted" style={{ color: "var(--ink)" }}>
              {lastUpdated
                ? `${t("dash.updated")} ${lastUpdated.toLocaleTimeString("en-US", {
                    timeZone: "Asia/Phnom_Penh",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`
                : t("dash.waiting")}
            </p>
          </div>
        </div>
      </header>

      {/* 4.1 Stat Cards */}
      <div className="stats-grid">
        <StatCard
          icon={UserCheck}
          label={t("dash.present")}
          value={counts.present}
          sub={`${counts.present} ${t("dash.of")} ${expectedEmployees} ${t("dash.staffPresent")}`}
          tone="present"
          onClick={() => setSelectedStat("present")}
        />
        <StatCard
          icon={Clock3}
          label={t("dash.late")}
          value={counts.late}
          sub={counts.late > 0 ? t("dash.lateSubChecked") : t("dash.lateSubNone")}
          tone="late"
          onClick={() => setSelectedStat("late")}
        />
        <StatCard
          icon={AlertTriangle}
          label={t("dash.absent")}
          value={counts.absent}
          sub={counts.absent > 0 ? t("dash.absentSubSome") : t("dash.absentSubNone")}
          tone="absent"
          onClick={() => setSelectedStat("absent")}
        />
        <StatCard
          icon={TrendingUp}
          label={t("dash.statRate")}
          value={`${attendanceRate}%`}
          sub={`${checkedIn} ${t("dash.of")} ${expectedEmployees} ${t("dash.expected")}`}
          tone="rate"
          progress={attendanceRate}
          onClick={() => setSelectedStat("rate")}
        />
      </div>

      {/* 4.2 Charts Grid */}
      <div className="dashboard-chart-grid">
        
        {/* Attendance Trend — full-width gradient area + slim secondary lines */}
        <article className="card dashboard-chart-card chart-card--trend">
          <div className="chart-card-header chart-card-header--row">
            <div className="chart-card-heading">
              <span className="chart-card-icon chart-card-icon--trend" aria-hidden="true">
                <TrendingUp size={17} />
              </span>
              <div>
                <h2 className="section-title">{t("dash.trendTitle")}</h2>
                <p className="muted">
                  {periodMode === "week"
                    ? t("dash.trendSubWeek")
                    : periodMode === "month"
                      ? t("dash.trendSubMonth")
                      : t("dash.trendSub")}
                </p>
              </div>
            </div>
            <div className="chart-legend-pills" role="group" aria-label={t("dash.trendTitle")}>
              {trendSeries.map((item) => {
                const hidden = hiddenTrendSeries.has(item.key);
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`chart-legend-pill${hidden ? " is-hidden" : ""}`}
                    onClick={() => toggleTrendSeries(item.key)}
                    aria-pressed={!hidden}
                    title={t(item.labelKey)}
                  >
                    <span className="chart-legend-pill-dot" style={{ background: item.color }} />
                    {t(item.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="dashboard-chart-box chart-box--trend">
            <ResponsiveContainer width="100%" height={288}>
              <ComposedChart data={trendData} margin={{ top: 12, right: 12, left: -14, bottom: 0 }}>
                <defs>
                  <linearGradient id="trendPresentFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--line-light)" strokeDasharray="4 6" />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: "var(--muted)" }}
                  dy={8}
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: "var(--muted)" }}
                  width={44}
                />
                <Tooltip
                  content={<LineTooltip />}
                  cursor={{ stroke: "var(--line)", strokeWidth: 1, strokeDasharray: "4 4" }}
                />
                {!hiddenTrendSeries.has("Present") && (
                  <Area
                    type="monotone"
                    dataKey="Present"
                    name={t("dash.present")}
                    stroke="#10b981"
                    strokeWidth={2.5}
                    fill="url(#trendPresentFill)"
                    dot={false}
                    activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--surface)" }}
                    animationDuration={700}
                  />
                )}
                {trendSeries
                  .filter((series) => series.key !== "Present" && !hiddenTrendSeries.has(series.key))
                  .map((series) => (
                    <Line
                      key={series.key}
                      type="monotone"
                      dataKey={series.key}
                      name={t(series.labelKey)}
                      stroke={series.color}
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }}
                      animationDuration={700}
                    />
                  ))}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </article>

        {/* Attendance Overview — stacked bar chart with department groups + rich legend */}
        <article className="card dashboard-chart-card chart-card--donut">
          <div className="chart-card-header chart-card-header--row">
            <div className="chart-card-heading">
              <span className="chart-card-icon chart-card-icon--overview" aria-hidden="true">
                <UserCheck size={17} />
              </span>
              <div>
                <h2 className="section-title">{t("dash.overviewTitle")}</h2>
                <p className="muted">{t("dash.overviewSub")} {isPeriodMode ? periodLabel : isToday ? t("dash.today") : selectedDate}.</p>
              </div>
            </div>
            <span className="chart-card-badge">{attendanceRate}%</span>
          </div>
          {overviewLegendData.length === 0 ? (
            <p className="dashboard-chart-empty chart-empty--donut">{t("dash.noData")}</p>
          ) : (
            <div className="chart-donut-layout">
              <div className="chart-stacked-wrap">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={overviewChartData} margin={{ top: 8, right: 8, left: -14, bottom: 0 }} barCategoryGap="28%">
                    <CartesianGrid vertical={false} stroke="var(--line-light)" strokeDasharray="4 6" />
                    <XAxis
                      dataKey="department"
                      tickLine={false}
                      axisLine={false}
                      interval="preserveStartEnd"
                      tick={{ fontSize: 11, fill: "var(--muted)" }}
                      dy={8}
                    />
                    <YAxis
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fontSize: 11, fill: "var(--muted)" }}
                      width={44}
                    />
                    <Tooltip
                      content={<LineTooltip />}
                      cursor={{ fill: "var(--company-subtle)", radius: 10 }}
                    />
                    {overviewSeries
                      .filter((series) => overviewLegendData.some((item) => item.key === series.key))
                      .map((series, index, visibleSeries) => (
                        <Bar
                          key={series.key}
                          dataKey={series.key}
                          name={t(series.labelKey)}
                          stackId="overviewStatus"
                          fill={series.color}
                          stroke="var(--surface)"
                          strokeWidth={1.5}
                          radius={index === visibleSeries.length - 1 ? [6, 6, 0, 0] : [0, 0, 0, 0]}
                          maxBarSize={48}
                          opacity={activeOverviewKey === undefined || activeOverviewKey === series.key ? 1 : 0.35}
                          animationDuration={700}
                          onMouseEnter={() =>
                            setActiveOverviewIndex(overviewLegendData.findIndex((item) => item.key === series.key))
                          }
                          onMouseLeave={() => setActiveOverviewIndex(null)}
                        />
                      ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <DonutLegendList
                data={overviewLegendData}
                activeIndex={activeOverviewIndex}
                onHover={setActiveOverviewIndex}
                onSelect={selectDonutSlice}
              />
            </div>
          )}
        </article>
        {/* Attendance Distribution — donut + rich legend */}
        <article className="card dashboard-chart-card chart-card--donut">
          <div className="chart-card-header chart-card-header--row">
            <div className="chart-card-heading">
              <span className="chart-card-icon chart-card-icon--distribution" aria-hidden="true">
                <Clock3 size={17} />
              </span>
              <div>
                <h2 className="section-title">{t("dash.distributionTitle")}</h2>
                <p className="muted">{t("dash.distributionSub")}</p>
              </div>
            </div>
            <span className="chart-card-badge">{expectedEmployees} {t("dash.staff")}</span>
          </div>
          {distributionChartData.length === 0 ? (
            <p className="dashboard-chart-empty chart-empty--donut">{t("dash.noData")}</p>
          ) : (
            <div className="chart-donut-layout">
              <div className="chart-donut-wrap">
                <ResponsiveContainer width="100%" height={184}>
                  <PieChart>
                    <Pie
                      data={distributionWithPct}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={62}
                      outerRadius={84}
                      paddingAngle={3}
                      cornerRadius={6}
                      stroke="var(--surface)"
                      strokeWidth={2}
                      startAngle={90}
                      endAngle={450}
                      onMouseEnter={(_, index) => setActiveDistributionIndex(index)}
                      onMouseLeave={() => setActiveDistributionIndex(null)}
                    >
                      {distributionWithPct.map((entry, index) => (
                        <Cell
                          key={entry.key}
                          fill={entry.color}
                          opacity={activeDistributionIndex === null || activeDistributionIndex === index ? 1 : 0.35}
                        />
                      ))}
                    </Pie>
                    <Tooltip content={<DonutTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="chart-donut-center" aria-live="polite">
                  {activeDistributionIndex !== null && distributionWithPct[activeDistributionIndex] ? (
                    <>
                      <strong>{distributionWithPct[activeDistributionIndex].value}</strong>
                      <span>{distributionWithPct[activeDistributionIndex].name}</span>
                      <em>{Math.round(distributionWithPct[activeDistributionIndex].percent)}%</em>
                    </>
                  ) : (
                    <>
                      <strong>{expectedEmployees}</strong>
                      <span>{t("dash.totalStaff")}</span>
                    </>
                  )}
                </div>
              </div>
              <DonutLegendList
                data={distributionChartData}
                activeIndex={activeDistributionIndex}
                onHover={setActiveDistributionIndex}
                onSelect={selectDonutSlice}
              />
            </div>
          )}
        </article>

        
      </div>

      {/* 4.3 Filter Bar */}
      <div className="dashboard-filter-bar" role="group" aria-label="Filter attendance records">
        <div className="dashboard-filter-controls">
          <div className="filter-search">
            <Search size={16} />
            <input
              type="text"
              placeholder={t("dash.searchPlaceholder")}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="filter-search-input"
            />
          </div>
          <div className="filter-select filter-select-custom">
            <button
              type="button"
              className="filter-select-trigger"
              onClick={(e) => {
                e.stopPropagation();
                setDepartmentDropdownOpen(!departmentDropdownOpen);
                setWorkingHoursDropdownOpen(false);
              }}
              aria-expanded={departmentDropdownOpen}
              aria-label="Select department"
            >
              <Filter size={16} />
              <span className="filter-select-value">
                {departmentFilter ? departmentFilter : t("dash.allDepartments")}
              </span>
              <ChevronDown
                size={14}
                className={`filter-select-chevron ${departmentDropdownOpen ? "is-open" : ""}`}
              />
            </button>
            {departmentDropdownOpen && (
              <div className="filter-select-options">
                <button
                  type="button"
                  className={`filter-select-option ${!departmentFilter ? "is-active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDepartmentFilter(null);
                    setDepartmentDropdownOpen(false);
                    setCurrentPage(1);
                  }}
                >
                  {t("dash.allDepartments")}
                </button>
                {departments.map((dept) => (
                  <button
                    key={dept}
                    type="button"
                    className={`filter-select-option ${departmentFilter === dept ? "is-active" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setDepartmentFilter(dept);
                      setDepartmentDropdownOpen(false);
                      setCurrentPage(1);
                    }}
                  >
                    {dept}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="filter-select filter-select-custom">
            <button
              type="button"
              className="filter-select-trigger"
              onClick={(e) => {
                e.stopPropagation();
                setRoleDropdownOpen(!roleDropdownOpen);
                setDepartmentDropdownOpen(false);
              }}
              aria-expanded={roleDropdownOpen}
              aria-label="Select role"
            >
              <UserCheck size={16} />
              <span className="filter-select-value">
                {roleFilter ? roleFilter : t("dash.allRoles")}
              </span>
              <ChevronDown
                size={14}
                className={`filter-select-chevron ${roleDropdownOpen ? "is-open" : ""}`}
              />
            </button>
            {roleDropdownOpen && (
              <div className="filter-select-options">
                <button
                  type="button"
                  className={`filter-select-option ${!roleFilter ? "is-active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRoleFilter(null);
                    setRoleDropdownOpen(false);
                    setCurrentPage(1);
                  }}
                >
                  {t("dash.allRoles")}
                </button>
                {roles.map((role) => (
                  <button
                    key={role}
                    type="button"
                    className={`filter-select-option ${roleFilter === role ? "is-active" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setRoleFilter(role);
                      setRoleDropdownOpen(false);
                      setCurrentPage(1);
                    }}
                  >
                    {role}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="dashboard-period-controls">
            <div className="history-mode-toggle dashboard-period-toggle" role="group" aria-label={t("dash.period")}>
              <button
                type="button"
                className={periodMode === "day" ? "active" : ""}
                onClick={() => {
                  setPeriodMode("day");
                  setCurrentPage(1);
                }}
                aria-pressed={periodMode === "day"}
              >
                {t("dash.day")}
              </button>
              <button
                type="button"
                className={periodMode === "week" ? "active" : ""}
                onClick={() => {
                  setPeriodMode("week");
                  setCurrentPage(1);
                }}
                aria-pressed={periodMode === "week"}
              >
                {t("dash.week")}
              </button>
              <button
                type="button"
                className={periodMode === "month" ? "active" : ""}
                onClick={() => {
                  setPeriodMode("month");
                  setCurrentPage(1);
                }}
                aria-pressed={periodMode === "month"}
              >
                {t("dash.month")}
              </button>
            </div>
            <div className="history-stepper dashboard-period-stepper">
              <button type="button" onClick={() => movePeriod(-1)} aria-label={t("dash.prevPeriod")} title={t("dash.prevPeriod")}>
                <ChevronLeft size={18} />
              </button>
              <button type="button" onClick={() => movePeriod(1)} aria-label={t("dash.nextPeriod")} title={t("dash.nextPeriod")}>
                <ChevronRight size={18} />
              </button>
            </div>
          </div>
          <div className="filter-select">
            <CalendarDays size={16} />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (!e.target.value) return;
                setSelectedDate(e.target.value);
                setCurrentPage(1);
              }}
              className="filter-select-input"
              aria-label={t("dash.date")}
            />
          </div>
          <div className="filter-select filter-select-custom">
            <button
              type="button"
              className="filter-select-trigger"
              onClick={(e) => {
                e.stopPropagation();
                setWorkingHoursDropdownOpen(!workingHoursDropdownOpen);
                setDepartmentDropdownOpen(false);
              }}
              aria-expanded={workingHoursDropdownOpen}
              aria-label="Working hours filter"
            >
              <Clock3 size={16} />
              <span className="filter-select-value">
                {workingHoursFilter === "all"
                  ? t("dash.whAll")
                  : workingHoursFilter === "full"
                    ? t("dash.whFull")
                    : workingHoursFilter === "under"
                      ? t("dash.whUnder")
                      : t("dash.whIncomplete")}
              </span>
              <ChevronDown
                size={14}
                className={`filter-select-chevron ${workingHoursDropdownOpen ? "is-open" : ""}`}
              />
            </button>
            {workingHoursDropdownOpen && (
              <div className="filter-select-options">
                <button
                  type="button"
                  className={`filter-select-option ${workingHoursFilter === "all" ? "is-active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setWorkingHoursFilter("all");
                    setWorkingHoursDropdownOpen(false);
                  }}
                >
                  {t("dash.whAll")}
                </button>
                <button
                  type="button"
                  className={`filter-select-option ${workingHoursFilter === "full" ? "is-active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setWorkingHoursFilter("full");
                    setWorkingHoursDropdownOpen(false);
                  }}
                >
                  {t("dash.whFull")}
                </button>
                <button
                  type="button"
                  className={`filter-select-option ${workingHoursFilter === "under" ? "is-active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setWorkingHoursFilter("under");
                    setWorkingHoursDropdownOpen(false);
                  }}
                >
                  {t("dash.whUnder")}
                </button>
                <button
                  type="button"
                  className={`filter-select-option ${workingHoursFilter === "incomplete" ? "is-active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setWorkingHoursFilter("incomplete");
                    setWorkingHoursDropdownOpen(false);
                  }}
                >
                  {t("dash.whIncomplete")}
                </button>
              </div>
            )}
          </div>
          <div className="report-export-menu">
            <button className="btn secondary report-export-btn" onClick={() => setExportMenuOpen((open) => !open)} aria-label={t("dash.export")}>
              <Download size={16} />
            </button>
            {exportMenuOpen && (
              <div className="report-export-options">
                <button type="button" onClick={() => handleExport("csv")}>
                  <Download size={15} /> CSV (.csv)
                </button>
                <button type="button" onClick={() => handleExport("excel")}>
                  <FileSpreadsheet size={15} /> Excel (.xlsx)
                </button>
                <button type="button" onClick={() => handleExport("pdf")}>
                  <FileText size={15} /> PDF (.pdf)
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="dashboard-filter-chips" role="group" aria-label={t("dash.status")}>
          {FILTER_CHIPS.map((chip) => {
            const count =
              chip.key === null
                ? totalStaff
                : chip.key === "present"
                  ? counts.present
                  : chip.key === "late"
                    ? counts.late
                    : chip.key === "absent"
                      ? counts.absent
                      : chip.key === "early"
                        ? counts.early
                        : chip.key === "permission"
                          ? counts.permission
                          : chip.key === "joined_event"
                            ? counts.joined_event
                            : counts.none;
            const active = filterStatus === chip.key;
            return (
              <button
                key={chip.labelKey}
                type="button"
                className={`filter-chip ${active ? "is-active" : ""}`}
                onClick={() => {
                  setFilterStatus(chip.key);
                  setCurrentPage(1);
                }}
                aria-pressed={active}
              >
                <span className="filter-chip-dot" style={{ background: chip.color }} />
                {t(chip.labelKey)}
                <span className="filter-chip-count">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4.3 Attendance Table */}
      <div className="card dashboard-records-card">
        <div className="card-header">
          <div className="card-title-section">
            <h2 className="section-title">{t("dash.tableTitle")}</h2>
            <p className="muted">
              {paginatedRows.length} {t("dash.of")} {visibleStaffRows.length} {t("dash.staff")} · {t("dash.page")} {currentPage} {t("dash.of")} {totalPages} · {t("dash.clickUserHint")}
            </p>
          </div>
        </div>

        <DataTable
          wrapClassName="dashboard-attendance-table-wrap"
          header={(
              <tr>
                <th>{t("dash.employee")}</th>
                <th>{t("dash.department")}</th>
                {isPeriodMode ? (
                  <>
                    <th>{t("dash.present")}</th>
                    <th>{t("dash.late")}</th>
                    <th>{t("dash.absent")}</th>
                    <th>{t("dash.permission")}</th>
                  </>
                ) : (
                  <>
                    <th>{t("dash.checkIn")}</th>
                    <th>{t("dash.lunchOut")}</th>
                    <th>{t("dash.afternoonIn")}</th>
                    <th>{t("dash.checkOut")}</th>
                  </>
                )}
                <th>{t("dash.workingHours")}</th>
              </tr>
          )}
        >
              {paginatedRows.map((row) => {
                const { staff, record, finalStatus, workingHours } = row;
                const openUserDetail = () => setSelectedUser(row);
                return (
                    <tr
                      key={staff.id}
                      className="dashboard-row-clickable"
                      tabIndex={0}
                      aria-haspopup="dialog"
                      aria-label={`${t("dash.viewUserDetails")} — ${staff.name}`}
                      title={t("dash.viewUserDetails")}
                      onClick={openUserDetail}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          openUserDetail();
                        }
                      }}
                    >
                      <td>
                        <div className="staff-line">
                          {staff.photoUrl ? (
                            <button
                              type="button"
                              className="table-avatar-button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setProfileImage({ src: staff.photoUrl || "", name: staff.name, role: staff.role });
                              }}
                              aria-label={`View ${staff.name} profile image`}
                            >
                              <Image
                                className="avatar-photo"
                                src={staff.photoUrl}
                                alt={staff.name}
                                width={44}
                                height={44}
                              />
                            </button>
                          ) : (
                            <span className="avatar">{getStaffInitials(staff.name)}</span>
                          )}
                          <div className="staff-line-meta">
                            <p className="item-title">{staff.name}</p>
                            <p className="muted staff-line-dept">{staff.department}</p>
                          </div>
                          <span className="staff-line-chevron" aria-hidden="true">
                            <ChevronDown size={14} />
                          </span>
                        </div>
                      </td>
                      <td>{staff.department}</td>
                      {isPeriodMode ? (
                        <>
                          <td>{row.presentDays}</td>
                          <td>{row.lateDays}</td>
                          <td>{row.absentDays}</td>
                          <td>{row.permissionDays}</td>
                        </>
                      ) : (
                        <>
                          <td>
                            <span>{formatTime(record?.morningIn || record?.checkIn)}</span>
                            {record?.morningIn && isLate(record.morningIn) && (
                              <p className="alert-inline dashboard-late-note">
                                {t("dash.late")} {getLateMinutes(record.morningIn)} {t("dash.min")}
                              </p>
                            )}
                          </td>
                          <td>
                            <span>{formatTime(record?.lunchOut)}</span>
                          </td>
                          <td>
                            <span>{formatTime(record?.afternoonIn)}</span>
                          </td>
                          <td>
                            <span>{formatTime(record?.endOut || record?.checkOut)}</span>
                          </td>
                        </>
                      )}
                      <td>
                        {isPeriodMode ? (
                          row.totalWorkingMinutes > 0 ? (
                            <span>{formatWorkingHours(row.totalWorkingMinutes)}</span>
                          ) : (
                            <span>—</span>
                          )
                        ) : workingHours && workingHours.isCountable ? (
                          <span>{formatWorkingHours(workingHours.totalMinutes)}</span>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                    </tr>
                );
              })}
              {paginatedRows.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <DashboardEmptyState message={t("dash.noData")} />
                  </td>
                </tr>
              )}
        </DataTable>

        {/* 4.3 Attendance Table — mobile card list (shown instead of the table on small screens) */}
        <div className="dashboard-attendance-mobile-list">
          {paginatedRows.length === 0 && <DashboardEmptyState message={t("dash.noData")} />}
          {paginatedRows.map((row) => {
            const { staff, record, finalStatus, workingHours } = row;
            const openUserDetail = () => setSelectedUser(row);
            return (
              <article
                key={staff.id}
                className="dashboard-attendance-mobile-card"
                role="button"
                tabIndex={0}
                aria-haspopup="dialog"
                aria-label={`${t("dash.viewUserDetails")} — ${staff.name}`}
                onClick={openUserDetail}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    openUserDetail();
                  }
                }}
              >
                <div className="dashboard-attendance-mobile-head">
                  <div className="staff-line">
                    {staff.photoUrl ? (
                      <Image
                        className="avatar-photo"
                        src={staff.photoUrl}
                        alt={staff.name}
                        width={40}
                        height={40}
                      />
                    ) : (
                      <span className="avatar">{getStaffInitials(staff.name)}</span>
                    )}
                    <div className="staff-line-meta">
                      <p className="item-title">{staff.name}</p>
                      <p className="muted staff-line-dept">{staff.department}</p>
                    </div>
                  </div>
                  <div className="dashboard-attendance-mobile-side">
                    <span className="dashboard-mobile-chevron" aria-hidden="true">
                      <ChevronDown size={16} />
                    </span>
                  </div>
                </div>
                {isPeriodMode ? (
                  <div className="dashboard-attendance-mobile-grid">
                    <div>
                      <span>{t("dash.present")}</span>
                      <strong>{row.presentDays}</strong>
                    </div>
                    <div>
                      <span>{t("dash.late")}</span>
                      <strong>{row.lateDays}</strong>
                    </div>
                    <div>
                      <span>{t("dash.absent")}</span>
                      <strong>{row.absentDays}</strong>
                    </div>
                    <div>
                      <span>{t("dash.permission")}</span>
                      <strong>{row.permissionDays}</strong>
                    </div>
                    <div>
                      <span>{t("dash.workingHours")}</span>
                      <strong>
                        {row.totalWorkingMinutes > 0
                          ? formatWorkingHours(row.totalWorkingMinutes)
                          : "—"}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="dashboard-attendance-mobile-grid">
                      <div>
                        <span>{t("dash.checkIn")}</span>
                        <strong>{formatTime(record?.morningIn || record?.checkIn)}</strong>
                      </div>
                      <div>
                        <span>{t("dash.lunchOut")}</span>
                        <strong>{formatTime(record?.lunchOut)}</strong>
                      </div>
                      <div>
                        <span>{t("dash.afternoonIn")}</span>
                        <strong>{formatTime(record?.afternoonIn)}</strong>
                      </div>
                      <div>
                        <span>{t("dash.checkOut")}</span>
                        <strong>{formatTime(record?.endOut || record?.checkOut)}</strong>
                      </div>
                      <div>
                        <span>{t("dash.workingHours")}</span>
                        <strong>
                          {workingHours && workingHours.isCountable
                            ? formatWorkingHours(workingHours.totalMinutes)
                            : "—"}
                        </strong>
                      </div>
                    </div>
                  </>
                )}
                {!isPeriodMode && record?.morningIn && isLate(record.morningIn) && (
                  <p className="alert-inline dashboard-late-note dashboard-mobile-late-note">
                    {t("dash.late")} {getLateMinutes(record.morningIn)} {t("dash.min")}
                  </p>
                )}
              </article>
            );
          })}
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="perm-pagination dashboard-pagination">
            <button
              type="button"
              className="perm-page-btn"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              aria-label={t("hist.previousPage")}
              title={t("hist.previousPage")}
            >
              ←
            </button>
            <span className="perm-page-status">
              {t("dash.page")} <strong>{currentPage}</strong> {t("dash.of")} {totalPages}
            </span>
            <button
              type="button"
              className="perm-page-btn"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              aria-label={t("hist.nextPage")}
              title={t("hist.nextPage")}
            >
              →
            </button>
          </div>
        )}
      </div>

      {selectedStat && (
        <div className="stat-detail-modal" role="dialog" aria-modal="true" aria-label={selectedStatLabel}>
          <button
            className="stat-detail-backdrop"
            type="button"
            onClick={() => setSelectedStat(null)}
            aria-label="Close"
          />
          <div className="stat-detail-dialog">
            <div className="stat-detail-head">
              <div className="stat-detail-head-copy">
                <p className="stat-detail-eyebrow">{t("dash.details")}</p>
                <h2 className="stat-detail-title">{selectedStatLabel}</h2>
                <p className="stat-detail-sub">
                  {statDetailRows.length} {t("dash.of")} {totalStaff} {t("dash.staff")} ·{" "}
                  {periodLabel}
                </p>
              </div>
              <button
                className="stat-detail-close"
                type="button"
                onClick={() => setSelectedStat(null)}
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>
            <div className="stat-detail-body">
              {statDetailRows.length === 0 ? (
                <p className="stat-detail-empty">{t("dash.noData")}</p>
              ) : (
                <ul className="stat-detail-list">
                  {statDetailRows.map((row) => {
                    const { staff, record, finalStatus } = row;
                    return (
                    <li
                      key={staff.id}
                      className="stat-detail-item is-clickable"
                      role="button"
                      tabIndex={0}
                      aria-haspopup="dialog"
                      aria-label={`${t("dash.viewUserDetails")} — ${staff.name}`}
                      onClick={() => setSelectedUser(row)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelectedUser(row);
                        }
                      }}
                    >
                      {staff.photoUrl ? (
                        <Image
                          className="avatar-photo"
                          src={staff.photoUrl}
                          alt={staff.name}
                          width={40}
                          height={40}
                        />
                      ) : (
                        <span className="avatar">{getStaffInitials(staff.name)}</span>
                      )}
                      <div className="stat-detail-item-meta">
                        <p className="item-title">{staff.name}</p>
                        <p className="muted staff-line-dept">{staff.department}</p>
                      </div>
                      <div className="stat-detail-item-side">
                        <span className={`pill ${finalStatus !== "-" ? statusClass(finalStatus) : "pending"}`}>
                          {statusLabel(finalStatus)}
                        </span>
                        <span className="stat-detail-item-time">
                          {isPeriodMode
                            ? `${row.presentDays}/${row.expectedDays}`
                            : formatTime(record?.morningIn || record?.checkIn)}
                        </span>
                      </div>
                    </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {profileImage && (
        <div className="profile-image-modal" role="dialog" aria-modal="true" aria-label="Profile image">
          <button className="profile-image-backdrop" type="button" onClick={() => setProfileImage(null)} aria-label="Close profile image" />
          <div className="profile-image-dialog">
            <button className="profile-image-close" type="button" onClick={() => setProfileImage(null)} aria-label="Close profile image">
              <X size={20} />
            </button>
            <div className="profile-image-frame">
              <Image
                src={profileImage.src}
                alt={`${profileImage.name} profile image`}
                width={720}
                height={720}
                className="profile-image-large"
              />
            </div>
            <div className="profile-image-details">
              <p className="profile-image-name">{profileImage.name}</p>
              <p className="profile-image-role">{profileImage.role}</p>
            </div>
          </div>
        </div>
      )}

      {selectedUser && (
        <UserDetailDialog
          detail={selectedUser}
          profile={selectedUserProfile}
          selectedDate={selectedDate}
          t={t}
          statusLabel={statusLabel}
          onClose={() => setSelectedUser(null)}
          onViewPhoto={
            selectedUser.staff.photoUrl
              ? () =>
                  setProfileImage({
                    src: selectedUser.staff.photoUrl || "",
                    name: selectedUser.staff.name,
                    role: selectedUser.staff.role,
                  })
              : undefined
          }
        />
      )}
    </section>
  );
}

/*──────────────────────────────────────────────────────────────*/
//  Filter chips
/*──────────────────────────────────────────────────────────────*/

const FILTER_CHIPS: { key: string | null; labelKey: TranslationKey; color: string }[] = [
  { key: null, labelKey: "dash.all", color: "#64748b" },
  { key: "present", labelKey: "dash.present", color: "#059669" },
  { key: "late", labelKey: "dash.late", color: "#b45309" },
  { key: "absent", labelKey: "dash.absent", color: "#b91c1c" },
  { key: "early", labelKey: "dash.earlyOut", color: "#1d4ed8" },
  { key: "permission", labelKey: "dash.permission", color: "#6d28d9" },
  { key: "joined_event", labelKey: "dash.joinedEvent", color: "#0369a1" },
  { key: "none", labelKey: "dash.pending", color: "#475569" },
];

