// src/features/attendance-history/components/attendanceHistoryPage.tsx

"use client";

import { BarChart3, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock, Download, FilePenLine, Search, Users, X } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getAbsenceCountingStartDate, getStaffInitials, isKhmerPublicHoliday } from "@/server/modules/attendance/utils/attendanceData";
import { calculateWorkingHours, formatWorkingHours } from "@/server/modules/attendance/utils/workingHours";
import { LEAVE_TYPE_LABELS, ATTENDANCE_STATUSES, ATTENDANCE_STATUS_COLORS } from "@/shared/types";
import type { AttendanceStatus } from "@/shared/types";
import { dialog } from "@/components/common/dialog-manager";
import { DataTable } from "@/components/common/DataTable";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import { formatDateDisplay } from "@/lib/format/dates";
import type { AttendanceRecord, AttendanceSnapshot, PermissionRequest, SessionUser } from "@/shared/types";
import {
  downloadCsvReport,
  downloadExcelReport,
  printReportPdf,
  REPORT_GROUP_LABELS,
  REPORT_HEADERS,
  type ReportFormat,
  type ReportGranularity,
  type ReportMeta,
  type ReportRow,
  type ReportScope,
  type ReportTotals,
} from "@/features/attendance-history/utils/export";

type HistoryMode = "day" | "week" | "month" | "year";
const CORRECTION_DRAFT_KEY = "ann-attendance-correction-draft";
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
// ~31 rows per page keeps a yearly report to roughly 12 predictable pages.
const YEAR_PAGE_SIZE = 31;
// Sentinel for the "All users" filter (privileged roles only): the history
// table, summary, chart and export then cover every staff member instead of
// a single selected user.
const ALL_STAFF_ID = "__all__";

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function parseLocalDate(value: string) {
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

function getRange(anchorIso: string, mode: HistoryMode) {
  const anchor = parseLocalDate(anchorIso);
  let start: Date;
  let end: Date;

  if (mode === "day") {
    start = anchor;
    end = anchor;
  } else if (mode === "week") {
    start = getWeekStart(anchor);
    end = addDays(start, 6);
  } else if (mode === "year") {
    start = new Date(anchor.getFullYear(), 0, 1);
    end = new Date(anchor.getFullYear(), 11, 31);
  } else {
    start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  }

  const dates: string[] = [];
  for (let date = new Date(start); date <= end; date = addDays(date, 1)) {
    dates.push(toIsoDate(date));
  }
  return { start, end, dates };
}

function formatDate(value: string) {
  return formatDateDisplay(value);
}

function formatRange(start: Date, end: Date, mode: HistoryMode) {
  if (mode === "day") {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Phnom_Penh",
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    }).format(start);
  }
  if (mode === "month") {
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
    }).format(start);
  }
  if (mode === "year") {
    return new Intl.DateTimeFormat("en-US", { year: "numeric" }).format(start);
  }
  const formatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
  return `${formatter.format(start)} - ${formatter.format(end)}`;
}

// Group an ascending list of ISO dates into report buckets for a granularity.
function groupDates(dates: string[], granularity: ReportGranularity) {
  const buckets = new Map<string, { key: string; label: string; dates: string[] }>();

  for (const date of dates) {
    const parsed = parseLocalDate(date);
    let key: string;
    let label: string;

    if (granularity === "daily") {
      key = date;
      label = formatDate(date);
    } else if (granularity === "weekly") {
      const weekStart = getWeekStart(parsed);
      key = toIsoDate(weekStart);
      const weekEnd = addDays(weekStart, 6);
      const formatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
      label = `${formatter.format(weekStart)} - ${formatter.format(weekEnd)}, ${weekEnd.getFullYear()}`;
    } else if (granularity === "monthly") {
      key = date.slice(0, 7);
      label = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(parsed);
    } else {
      key = date.slice(0, 4);
      label = key;
    }

    const existing = buckets.get(key);
    if (existing) existing.dates.push(date);
    else buckets.set(key, { key, label, dates: [date] });
  }

  return Array.from(buckets.values());
}

function modeToGranularity(mode: HistoryMode): ReportGranularity {
  if (mode === "day") return "daily";
  if (mode === "week") return "weekly";
  if (mode === "year") return "yearly";
  return "monthly";
}

// Inclusive list of ISO dates between two ISO dates (empty when invalid/reversed).
function datesBetween(fromIso: string, toIso: string) {
  const result: string[] = [];
  if (!fromIso || !toIso) return result;
  const cursorStart = parseLocalDate(fromIso);
  const end = parseLocalDate(toIso);
  if (Number.isNaN(cursorStart.getTime()) || Number.isNaN(end.getTime()) || cursorStart > end) return result;
  for (let cursor = cursorStart; cursor <= end; cursor = addDays(cursor, 1)) {
    result.push(toIsoDate(cursor));
  }
  return result;
}

function formatIsoRange(fromIso: string, toIso: string) {
  const from = parseLocalDate(fromIso);
  const to = parseLocalDate(toIso);
  const dayFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  if (fromIso === toIso) return dayFormatter.format(from);
  return `${dayFormatter.format(from)} - ${dayFormatter.format(to)}`;
}

function isWeekend(dateIso: string) {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    weekday: "long",
  }).format(parseLocalDate(dateIso));
  return weekday === "Saturday" || weekday === "Sunday";
}

function permissionCoversDate(permission: PermissionRequest, dateIso: string) {
  const from = permission.fromDate;
  const to = permission.toDate || permission.fromDate;
  return permission.status === "approved" && dateIso >= from && dateIso <= to;
}

function getRecordStatus(record: AttendanceRecord | undefined, permission: PermissionRequest | undefined, dayOff: boolean, upcoming: boolean, beforeAbsenceStart: boolean) {
  if (upcoming) return "upcoming";
  if (dayOff) return "day off";
  if (beforeAbsenceStart) return "not started";
  if (permission) return "on_leave";
  return record?.status || "absent";
}

// Modern, card-style tooltip for the attendance history chart.
type ChartTooltipEntry = {
  name?: string | number;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
  payload?: { fullLabel?: string; rate?: number; expected?: number };
};
const TOOLTIP_STATUS_COLORS: Record<string, string> = {
  present: "#10b981",
  late: "#f59e0b",
  absent: "#f43f5e",
  permission: "#8b5cf6",
};
function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: ChartTooltipEntry[]; label?: string | number }) {
  if (!active || !payload || payload.length === 0) return null;
  const datum = payload[0]?.payload;
  const title = datum?.fullLabel || (label !== undefined ? String(label) : "");
  const entries = payload
    .map((entry) => ({ entry, value: Number(entry.value) || 0 }))
    .filter(({ value }) => value > 0)
    .sort((a, b) => b.value - a.value);
  const total = entries.reduce((sum, { value }) => sum + value, 0);
  return (
    <div className="history-chart-tooltip">
      {title && <p className="history-chart-tooltip-label">{title}</p>}
      <div className="history-chart-tooltip-rows">
        {entries.map(({ entry, value }) => {
          const nameKey = String(entry.name ?? "").toLowerCase();
          const color =
            TOOLTIP_STATUS_COLORS[nameKey] ??
            (nameKey.includes("present") ? TOOLTIP_STATUS_COLORS.present : "") ??
            (nameKey.includes("late") ? TOOLTIP_STATUS_COLORS.late : "") ??
            (nameKey.includes("absent") ? TOOLTIP_STATUS_COLORS.absent : "") ??
            (nameKey.includes("permission") ? TOOLTIP_STATUS_COLORS.permission : "") ??
            "var(--muted)";
          return (
            <div className="history-chart-tooltip-row" key={String(entry.dataKey ?? entry.name)}>
              <span className="history-chart-tooltip-dot" style={{ background: color }} />
              <span className="history-chart-tooltip-name">{entry.name}</span>
              <span className="history-chart-tooltip-value">{value}</span>
            </div>
          );
        })}
      </div>
      {total > 0 && (
        <div className="history-chart-tooltip-total">
          <span>Total</span>
          <span>
            {total}
            {typeof datum?.rate === "number" && datum.expected ? ` · ${datum.rate}%` : ""}
          </span>
        </div>
      )}
    </div>
  );
}

export default function AttendanceHistoryPage({
  snapshot,
  currentUser,
  onRequestCorrection,
  onRefresh,
}: {
  snapshot: AttendanceSnapshot;
  currentUser: SessionUser | null;
  onRequestCorrection: () => void;
  onRefresh?: () => void | Promise<void>;
}) {
  const isBoss = currentUser?.role === "boss";
  const isSuperAdmin = currentUser?.role === "super_admin";
  const canViewAllStaff = isBoss || isSuperAdmin;
  const canEditStatus =
    canViewAllStaff || currentUser?.role === "admin" || currentUser?.role === "hr";
  const { t } = useLanguage();
  const groupLabelKey: Record<ReportGranularity, TranslationKey> = {
    daily: "hist.groupDaily",
    weekly: "hist.groupWeekly",
    monthly: "hist.groupMonthly",
    yearly: "hist.groupYearly",
  };
  const ownStaffId = currentUser?.staffId || "";
  const [mode, setMode] = useState<HistoryMode>("month");
  const [anchorDate, setAnchorDate] = useState(todayIso());
  const [page, setPage] = useState(0);
  const [selectedStaffId, setSelectedStaffId] = useState(
    canViewAllStaff ? snapshot.staff[0]?.id || ownStaffId : ownStaffId
  );
  const [userSearch, setUserSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<AttendanceStatus | "all">("all");
  // Chart series visibility — toggled from the legend pills above the chart.
  const [hiddenHistorySeries, setHiddenHistorySeries] = useState<Set<string>>(new Set());
  // Custom date range filter — when both ends are set it overrides the
  // mode-based range so users can view an arbitrary span of history.
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [savingStatusId, setSavingStatusId] = useState<string | null>(null);
  // Shows a loading overlay over the yearly report while fresh data is fetched.
  // A token guards against races so only the latest request clears the loader.
  const [isYearLoading, setIsYearLoading] = useState(false);
  const yearLoadToken = useRef(0);
  const peopleTrackRef = useRef<HTMLDivElement>(null);

  const STATUS_LABEL_KEYS: Record<AttendanceStatus, TranslationKey> = {
    present: "hist.present",
    absent: "hist.absent",
    late: "hist.late",
    half_day: "hist.halfDay",
    early_leave: "hist.earlyLeave",
    incomplete: "hist.incomplete",
    on_leave: "hist.permission",
    holiday: "hist.holiday",
    day_off: "hist.dayOff",
    joined_event: "hist.joinedEvent",
  };

  function statusLabel(status: string): string {
    if (status === "day off") return t("hist.dayOff");
    if (status === "upcoming") return t("hist.upcoming");
    if (status === "not started") return t("hist.notStarted");
    const key = STATUS_LABEL_KEYS[status as AttendanceStatus];
    return key ? t(key) : status;
  }

  function statusColor(status: string): string {
    return ATTENDANCE_STATUS_COLORS[status as AttendanceStatus] ?? "var(--muted)";
  }

  async function updateStatus(record: AttendanceRecord, next: AttendanceStatus) {
    if (!canEditStatus) return;
    setSavingStatusId(record.id);
    try {
      const res = await fetch("/api/v1/attendance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordId: record.id, status: next }),
      });
      const data = await res.json().catch(() => ({}) as { message?: string });
      if (!res.ok) throw new Error(data.message || "Failed to update status");
      await onRefresh?.();
      void dialog.show({
        icon: "success",
        title: t("hist.statusUpdated"),
        text: t("hist.statusUpdatedText"),
        confirmButtonColor: "#086444",
        timer: 1500,
        timerProgressBar: true,
      });
    } catch (err) {
      void dialog.show({
        icon: "error",
        title: t("hist.statusUpdateFailed"),
        text: err instanceof Error ? err.message : t("hist.statusUpdateFailedText"),
        confirmButtonColor: "#086444",
      });
    } finally {
      setSavingStatusId(null);
    }
  }

  const [exportOpen, setExportOpen] = useState(false);
  const [exportGroup, setExportGroup] = useState<ReportGranularity>("monthly");
  const [exportFormat, setExportFormat] = useState<ReportFormat>("excel");
  const [exportScope, setExportScope] = useState<ReportScope>(canViewAllStaff ? "all" : "selected");
  const [exportFrom, setExportFrom] = useState(todayIso());
  const [exportTo, setExportTo] = useState(todayIso());

  useEffect(() => {
    if (!exportOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setExportOpen(false);
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [exportOpen]);

  const isAllUsersSelected = canViewAllStaff && selectedStaffId === ALL_STAFF_ID;
  const staffId = canViewAllStaff && !isAllUsersSelected ? selectedStaffId : ownStaffId;
  const selectedStaff = isAllUsersSelected
    ? undefined
    : snapshot.staff.find((staff) => staff.id === staffId);
  // Staff covered by the current user filter: everyone in "All users" mode,
  // otherwise just the selected user (or the signed-in user for own history).
  const filteredStaff = isAllUsersSelected
    ? snapshot.staff
    : selectedStaff
      ? [selectedStaff]
      : [];

  const visibleStaff = useMemo(() => {
    const term = userSearch.trim().toLowerCase();
    if (!term) return snapshot.staff;
    return snapshot.staff.filter((staff) =>
      [staff.name, staff.department, staff.role, staff.email]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term))
    );
  }, [snapshot.staff, userSearch]);

  const { start, end, dates } = useMemo(() => getRange(anchorDate, mode), [anchorDate, mode]);
  // When a custom date range is set it overrides the mode-based range so users
  // can view an arbitrary span of history.
  const filterDates = useMemo(() => {
    if (dateFrom && dateTo && dateFrom <= dateTo) {
      return datesBetween(dateFrom, dateTo);
    }
    return dates;
  }, [dates, dateFrom, dateTo]);
  const canRequestCorrection = !canViewAllStaff && !!ownStaffId;

  // Index records and permissions once so per-day lookups stay O(1) even for a
  // full-year range (365 days x every staff member).
  const recordByKey = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const record of snapshot.records) {
      map.set(`${record.staffId}|${record.date}`, record);
    }
    return map;
  }, [snapshot.records]);

  const permissionsByStaff = useMemo(() => {
    const map = new Map<string, PermissionRequest[]>();
    for (const permission of snapshot.permissions) {
      const list = map.get(permission.staffId);
      if (list) list.push(permission);
      else map.set(permission.staffId, [permission]);
    }
    return map;
  }, [snapshot.permissions]);

  const findPermission = useCallback(
    (targetStaffId: string, date: string) =>
      permissionsByStaff.get(targetStaffId)?.find((permission) => permissionCoversDate(permission, date)),
    [permissionsByStaff]
  );

  // Absence counting starts at each staff member's first recorded day (or join
  // date). Precompute it once so the per-day loops stay cheap for a year range.
  const absenceStartByStaff = useMemo(() => {
    const map = new Map<string, string>();
    for (const staff of snapshot.staff) {
      map.set(staff.id, getAbsenceCountingStartDate(staff, snapshot.records));
    }
    return map;
  }, [snapshot.staff, snapshot.records]);

  const countsAbsence = useCallback(
    (targetStaffId: string, date: string) => {
      const startDate = absenceStartByStaff.get(targetStaffId);
      return !startDate || date >= startDate;
    },
    [absenceStartByStaff]
  );

  // One history row for a given staff member on a given date. In "All users"
  // mode this runs for every staff member × every date in the range; otherwise
  // only for the selected user, preserving the original single-user behaviour.
  const buildRow = useCallback(
    (staff: (typeof snapshot.staff)[number] | undefined, date: string) => {
      const targetStaffId = staff?.id || staffId;
      const record = recordByKey.get(`${targetStaffId}|${date}`);
      const permission = findPermission(targetStaffId, date);
      const dayOff = isWeekend(date);
      const holiday = isKhmerPublicHoliday(date);
      const upcoming = date > todayIso();
      const beforeAbsenceStart = staff ? !countsAbsence(targetStaffId, date) : false;
      const status = getRecordStatus(record, permission, dayOff, upcoming, beforeAbsenceStart);
      const note = permission
        ? `${LEAVE_TYPE_LABELS[permission.leaveType]}: ${permission.reason}`
        : holiday
          ? `${holiday.nameEn || holiday.nameKm}`
          : record?.note || (status === "absent" ? t("hist.noPermissionRecorded") : "");

      // Approved leave (any type) excuses the day — never count working hours.
      const workingHours = (record && !permission) ? calculateWorkingHours(record as AttendanceRecord) : null;
      return { date, staff, record, permission, dayOff, status, note, workingHours };
    },
    [recordByKey, findPermission, countsAbsence, staffId, t, snapshot]
  );

  const rows = useMemo(
    () =>
      isAllUsersSelected
        ? filterDates.flatMap((date) => snapshot.staff.map((staff) => buildRow(staff, date)))
        : filterDates.map((date) => buildRow(selectedStaff, date)),
    [isAllUsersSelected, filterDates, snapshot.staff, buildRow, selectedStaff]
  );

  // Apply the status filter to the whole range first, then paginate the filtered
  // set with a fixed offset page size. Yearly mode keeps ~31 rows per page;
  // day/week/month use 10 per page. Filtering before paginating keeps the page
  // count and the visible rows in sync so the status filter actually works.
  // "All users" expands to one row per user per day, so use a larger page to
  // keep paging through a month/year of everyone practical.
  const pageSize = isAllUsersSelected ? (mode === "year" ? YEAR_PAGE_SIZE : 25) : mode === "year" ? YEAR_PAGE_SIZE : 10;
  const filteredRows = useMemo(
    () => (statusFilter === "all" ? rows : rows.filter((row) => row.status === statusFilter)),
    [rows, statusFilter]
  );
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleRows = useMemo(
    () => filteredRows.slice(currentPage * pageSize, currentPage * pageSize + pageSize),
    [filteredRows, currentPage, pageSize]
  );

  const summary = useMemo(() => ({
    present: rows.filter((row) => row.status === "present" || row.status === "joined_event").length,
    late: rows.filter((row) => row.status === "late").length,
    absent: rows.filter((row) => row.status === "absent").length,
    permission: rows.filter((row) => row.status === "on_leave").length,
  }), [rows]);

  // Years available for the yearly report: every year present in the records,
  // plus the current and selected year so the dropdown is never empty.
  const selectedYear = parseLocalDate(anchorDate).getFullYear();
  const yearOptions = useMemo(() => {
    const years = new Set<number>();
    for (const record of snapshot.records) {
      const year = Number(record.date.slice(0, 4));
      if (Number.isFinite(year)) years.add(year);
    }
    years.add(parseLocalDate(todayIso()).getFullYear());
    years.add(parseLocalDate(anchorDate).getFullYear());
    return Array.from(years).sort((a, b) => b - a);
  }, [snapshot.records, anchorDate]);

  // Yearly report pagination resets to the first page whenever the range or the
  // selected person changes.
  // Re-fetch the snapshot (network) and show the yearly loading overlay until the
  // fresh data is ready. A token ensures only the most recent request can clear
  // the loader, so rapid year changes never flash the spinner off too early.
  async function loadYearData() {
    const token = ++yearLoadToken.current;
    setIsYearLoading(true);
    try {
      await onRefresh?.();
    } catch {
      // Ignore refresh errors — the overlay is dismissed in finally regardless.
    } finally {
      if (token === yearLoadToken.current) setIsYearLoading(false);
    }
  }

  function changeMode(next: HistoryMode) {
    setMode(next);
    setPage(0);
    // Switching range mode clears any custom date range.
    setDateFrom("");
    setDateTo("");
    // Switching into the yearly report loads a large range — show the loader.
    if (next === "year") void loadYearData();
  }

  // Reset to the first page whenever the status filter changes so the filtered
  // result is always visible from the top.
  function changeStatusFilter(next: AttendanceStatus | "all") {
    setStatusFilter(next);
    setPage(0);
  }

  function changeDateRange(from: string, to: string) {
    setDateFrom(from);
    setDateTo(to);
    setPage(0);
  }

  function clearDateRange() {
    setDateFrom("");
    setDateTo("");
    setPage(0);
  }

  function changeAnchor(next: string) {
    setAnchorDate(next);
    setPage(0);
    // Changing the anchor clears any custom date range so the view returns
    // to the mode-based range.
    setDateFrom("");
    setDateTo("");
    // Changing the anchor while in year mode re-fetches a full year of data.
    if (mode === "year") void loadYearData();
  }

  function changeStaff(next: string) {
    setSelectedStaffId(next);
    setPage(0);
  }

  function selectYear(year: number) {
    const current = parseLocalDate(anchorDate);
    changeAnchor(toIsoDate(new Date(year, current.getMonth(), 1)));
  }

  // Daily overview: aggregates every day in the selected range for the users
  // covered by the user filter — everyone in "All users" mode, otherwise the
  // selected user (or the signed-in user for own history).
  const dailyReportStaff = filteredStaff;

  const dailyReport = useMemo(() => filterDates.map((date) => {
    let present = 0;
    let late = 0;
    let absent = 0;
    let permission = 0;

    dailyReportStaff.forEach((staff) => {
      const record = recordByKey.get(`${staff.id}|${date}`);
      const staffPermission = findPermission(staff.id, date);
      const status = getRecordStatus(
        record,
        staffPermission,
        isWeekend(date),
        date > todayIso(),
        !countsAbsence(staff.id, date)
      );

      if (status === "present" || status === "joined_event" || status === "early_leave") present += 1;
      else if (status === "late") late += 1;
      else if (status === "absent") absent += 1;
      else if (status === "on_leave") permission += 1;
    });

    const expected = present + late + absent;
    const rate = expected > 0 ? Math.round(((present + late) / expected) * 100) : 0;
    const parsed = parseLocalDate(date);

    return {
      date,
      fullLabel: formatDate(date),
      label: mode === "week"
        ? new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Phnom_Penh", weekday: "short" }).format(parsed)
        : String(parsed.getDate()),
      present,
      late,
      absent,
      permission,
      expected,
      rate,
    };
  }), [dailyReportStaff, filterDates, recordByKey, findPermission, countsAbsence, mode]);

  const dailyReportTotals = useMemo(() => dailyReport.reduce((acc, day) => ({
    present: acc.present + day.present,
    late: acc.late + day.late,
    absent: acc.absent + day.absent,
    permission: acc.permission + day.permission,
  }), { present: 0, late: 0, absent: 0, permission: 0 }), [dailyReport]);

  // Stacked-bar series for the history chart — order matters: the last visible
  // series carries the rounded top corners of each bar.
  const historyChartSeries: { key: "present" | "late" | "absent" | "permission"; label: string; color: string; fill: string; total: number }[] = [
    { key: "present", label: t("hist.present"), color: "#10b981", fill: "url(#histFillPresent)", total: dailyReportTotals.present },
    { key: "late", label: t("hist.late"), color: "#f59e0b", fill: "url(#histFillLate)", total: dailyReportTotals.late },
    { key: "absent", label: t("hist.absent"), color: "#f43f5e", fill: "url(#histFillAbsent)", total: dailyReportTotals.absent },
    { key: "permission", label: t("hist.permission"), color: "#8b5cf6", fill: "url(#histFillPermission)", total: dailyReportTotals.permission },
  ];
  const visibleHistorySeries = historyChartSeries.filter((series) => !hiddenHistorySeries.has(series.key));

  function toggleHistorySeries(key: string) {
    setHiddenHistorySeries((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // A year has ~365 daily buckets, which is unreadable in the chart. Aggregate the
  // daily figures into 12 monthly buckets for the yearly view; other modes render
  // one bucket per day.
  const chartData = useMemo(() => {
    if (mode !== "year") return dailyReport;

    const buckets = MONTHS_SHORT.map((label, month) => ({
      label,
      date: "",
      fullLabel: new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(
        new Date(start.getFullYear(), month, 1)
      ),
      present: 0,
      late: 0,
      absent: 0,
      permission: 0,
      expected: 0,
    }));

    dailyReport.forEach((day) => {
      const month = parseLocalDate(day.date).getMonth();
      const bucket = buckets[month];
      bucket.present += day.present;
      bucket.late += day.late;
      bucket.absent += day.absent;
      bucket.permission += day.permission;
      bucket.expected += day.expected;
    });

    return buckets.map((bucket) => ({
      ...bucket,
      rate: bucket.expected > 0
        ? Math.round(((bucket.present + bucket.late) / bucket.expected) * 100)
        : 0,
    }));
  }, [dailyReport, mode, start]);

  // One row per day: the daily summary plus the selected user's record.
  const combinedRows = useMemo(() => {
    const dayByDate = new Map(dailyReport.map((day) => [day.date, day]));
    return visibleRows.map((row) => ({ row, day: dayByDate.get(row.date) }));
  }, [dailyReport, visibleRows]);

  function scrollPeople(direction: -1 | 1) {
    peopleTrackRef.current?.scrollBy({ left: direction * 240, behavior: "smooth" });
  }

  function moveRange(direction: -1 | 1) {
    const current = parseLocalDate(anchorDate);
    let next: Date;
    if (mode === "day") {
      next = addDays(current, direction);
    } else if (mode === "week") {
      next = addDays(current, direction * 7);
    } else if (mode === "year") {
      next = new Date(current.getFullYear() + direction, current.getMonth(), 1);
    } else {
      next = new Date(current.getFullYear(), current.getMonth() + direction, 1);
    }
    changeAnchor(toIsoDate(next));
  }

  // ── Report export (daily / weekly / monthly / yearly) ─────────────────────
  function buildReport(granularity: ReportGranularity, scope: ReportScope) {
    const reportStaff = scope === "all" || isAllUsersSelected ? snapshot.staff : selectedStaff ? [selectedStaff] : [];
    const reportRows: ReportRow[] = [];
    const totals: ReportTotals = { present: 0, late: 0, absent: 0, permission: 0, expected: 0, rate: 0, workingMinutes: 0 };

    groupDates(datesBetween(exportFrom, exportTo), granularity).forEach((bucket) => {
      reportStaff.forEach((staff) => {
        let present = 0;
        let late = 0;
        let absent = 0;
        let permission = 0;
        let workingMinutes = 0;

        bucket.dates.forEach((date) => {
          const record = recordByKey.get(`${staff.id}|${date}`);
          const staffPermission = findPermission(staff.id, date);
          const status = getRecordStatus(
            record,
            staffPermission,
            isWeekend(date),
            date > todayIso(),
            !countsAbsence(staff.id, date)
          );

          if (status === "present" || status === "joined_event" || status === "early_leave") present += 1;
          else if (status === "late") late += 1;
          else if (status === "absent") absent += 1;
          else if (status === "on_leave") permission += 1;

          // Sum worked time from complete four-scan records only.
          // Approved leave (any type) excuses the day — never count working hours.
          if (record && !staffPermission) {
            const hours = calculateWorkingHours(record);
            if (hours.isComplete) workingMinutes += hours.totalMinutes;
          }
        });

        const expected = present + late + absent;
        const rate = expected > 0 ? Math.round(((present + late) / expected) * 100) : 0;

        reportRows.push({
          period: bucket.key,
          periodLabel: bucket.label,
          staffName: staff.name,
          department: staff.department || "-",
          present,
          late,
          absent,
          permission,
          expected,
          rate,
          workingMinutes,
        });

        totals.present += present;
        totals.late += late;
        totals.absent += absent;
        totals.permission += permission;
        totals.workingMinutes += workingMinutes;
      });
    });

    totals.expected = totals.present + totals.late + totals.absent;
    totals.rate = totals.expected > 0
      ? Math.round(((totals.present + totals.late) / totals.expected) * 100)
      : 0;

    return { rows: reportRows, totals };
  }

  function openExportDialog() {
    setExportGroup(modeToGranularity(mode));
    // Default the export scope to whatever the user filter is showing.
    setExportScope(canViewAllStaff ? (isAllUsersSelected ? "all" : "selected") : "selected");
    setExportFrom(toIsoDate(start));
    setExportTo(toIsoDate(end));
    setExportOpen(true);
  }

  function handleReportExport() {
    if (!exportFrom || !exportTo || exportFrom > exportTo) return;
    const effectiveScope: ReportScope = isAllUsersSelected ? "all" : exportScope;
    const { rows: reportRows, totals } = buildReport(exportGroup, effectiveScope);
    const groupLabel = REPORT_GROUP_LABELS[exportGroup];
    const meta: ReportMeta = {
      title: `Attendance Report — ${groupLabel}`,
      groupLabel,
      rangeLabel: formatIsoRange(exportFrom, exportTo),
      usersLabel: effectiveScope === "all"
        ? `All users (${snapshot.staff.length})`
        : selectedStaff?.name || currentUser?.name || "Selected user",
      generatedAt: new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Phnom_Penh",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date()),
    };
    const base = `attendance-${exportGroup}-${exportFrom}-to-${exportTo}-${effectiveScope}`;

    if (exportFormat === "csv") {
      downloadCsvReport({ filename: `${base}.csv`, meta, rows: reportRows, totals });
    } else if (exportFormat === "excel") {
      void downloadExcelReport({ filename: `${base}.xlsx`, sheetName: `${groupLabel} Report`, meta, rows: reportRows, totals });
    } else {
      printReportPdf({ filename: `${base}.pdf`, meta, headers: REPORT_HEADERS, rows: reportRows, totals });
    }

    setExportOpen(false);
  }

  function canRequestRowCorrection(row: (typeof rows)[number]) {
    return canRequestCorrection && ["absent", "late", "early_leave"].includes(row.status);
  }

  function requestCorrection(row: (typeof rows)[number]) {
    window.sessionStorage.setItem(CORRECTION_DRAFT_KEY, JSON.stringify({
      date: row.date,
      checkIn: row.record?.checkIn || "",
      checkOut: row.record?.checkOut || "",
      reason: `Attendance history shows ${row.status} on ${row.date}. Please correct this record.`,
    }));
    onRequestCorrection();
  }

  const exportPeriodCount = exportOpen && exportFrom && exportTo && exportFrom <= exportTo
    ? groupDates(datesBetween(exportFrom, exportTo), exportGroup).length
    : 0;

  return (
    <section className="attendance-page">
      <header className="att-header">
        <div className="att-header-content">
          <div className="att-header-badge">
            <CalendarDays size={16} />
            <span>{t("hist.badge")}</span>
          </div>
          <h1 className="att-header-title">{t("hist.title")}</h1>
          <p className="att-header-sub">{t("hist.subtitle")}</p>
        </div>
      </header>

      <div className="attendance-history-grid">
        {canViewAllStaff && (
          <div className="att-card attendance-history-people">
            <div className="att-card-header">
              <h2 className="att-card-title">
                <Users size={18} />
                {t("hist.allUsers")}
                <span className="att-card-count">{snapshot.staff.length}</span>
              </h2>
              <div className="history-people-nav">
                <span className="muted history-people-hint">{t("hist.scrollHint")}</span>
                <button
                  type="button"
                  className="history-people-nav-btn"
                  onClick={() => scrollPeople(-1)}
                  aria-label={t("hist.scrollLeft")}
                  title={t("hist.scrollLeft")}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="history-people-nav-btn"
                  onClick={() => scrollPeople(1)}
                  aria-label={t("hist.scrollRight")}
                  title={t("hist.scrollRight")}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
            <div className={`history-people-search${userSearch ? " has-value" : ""}`}>
              <Search size={16} className="history-people-search-icon" />
              <input
                type="search"
                placeholder={t("hist.searchPlaceholder")}
                value={userSearch}
                onChange={(event) => setUserSearch(event.target.value)}
                aria-label={t("hist.searchPlaceholder")}
              />
              {userSearch && (
                <button
                  type="button"
                  className="history-people-search-clear"
                  onClick={() => setUserSearch("")}
                  aria-label="Clear search"
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="attendance-history-people-grid" ref={peopleTrackRef}>
              <button
                type="button"
                className={`history-person-card history-person-card--all ${isAllUsersSelected ? "active" : ""}`}
                onClick={() => changeStaff(ALL_STAFF_ID)}
                aria-pressed={isAllUsersSelected}
                title={t("hist.allUsers")}
              >
                <span className="avatar history-all-users-avatar" aria-hidden="true">
                  <Users size={18} />
                </span>
                <span className="history-person-meta">
                  <span className="history-person-name">
                    {t("hist.allUsers")} ({snapshot.staff.length})
                  </span>
                  <span className="history-person-role">{t("hist.allUsersSub")}</span>
                </span>
              </button>
              {visibleStaff.map((staff) => {
                const isActive = staff.id === selectedStaffId;
                return (
                  <button
                    key={staff.id}
                    type="button"
                    className={`history-person-card ${isActive ? "active" : ""}`}
                    onClick={() => changeStaff(staff.id)}
                    aria-pressed={isActive}
                    title={`${t("hist.viewHistoryFor")} ${staff.name}`}
                  >
                    {staff.photoUrl ? (
                      <Image
                        className="history-person-avatar"
                        src={staff.photoUrl}
                        alt={staff.name}
                        width={40}
                        height={40}
                      />
                    ) : (
                      <span className="avatar">{getStaffInitials(staff.name)}</span>
                    )}
                    <span className="history-person-meta">
                      <span className="history-person-name">{staff.name}</span>
                      <span className="history-person-role">
                        {staff.department} · {staff.role}
                      </span>
                    </span>
                  </button>
                );
              })}
              {visibleStaff.length === 0 && (
                <p className="history-people-empty">{t("hist.noUsers")}</p>
              )}
            </div>
          </div>
        )}

        <div className="att-card attendance-history-controls">
          <div className="attendance-history-person">
            {isAllUsersSelected ? (
              <span className="avatar history-all-users-avatar" aria-hidden="true"><Users size={18} /></span>
            ) : (
              <span className="avatar">{selectedStaff ? getStaffInitials(selectedStaff.name) : "?"}</span>
            )}
            <div>
              <p className="item-title">
                {isAllUsersSelected
                  ? `${t("hist.allUsers")} (${snapshot.staff.length})`
                  : selectedStaff?.name || currentUser?.name || t("hist.myAttendance")}
              </p>
              <p className="muted">
                {t("hist.viewing")} {dateFrom && dateTo ? formatIsoRange(dateFrom, dateTo) : formatRange(start, end, mode)}
              </p>
            </div>
          </div>

          <div className={`history-control-row${canViewAllStaff ? " history-control-row--with-staff" : ""}`}>
            {canViewAllStaff && (
              <div className="field">
                <label htmlFor="history-staff">{t("hist.staff")}</label>
                <select id="history-staff" value={selectedStaffId} onChange={(event) => changeStaff(event.target.value)}>
                  <option value={ALL_STAFF_ID}>{t("hist.allUsers")} ({snapshot.staff.length})</option>
                  {visibleStaff.map((staff) => (
                    <option key={staff.id} value={staff.id}>{staff.name}</option>
                  ))}
                  {/* Keep the current selection selectable even when the people search filters it out. */}
                  {selectedStaff && !visibleStaff.some((staff) => staff.id === selectedStaff.id) && (
                    <option value={selectedStaff.id}>{selectedStaff.name}</option>
                  )}
                </select>
              </div>
            )}
            <div className="field">
              <label htmlFor="history-date">{t("hist.date")}</label>
              <input id="history-date" type="date" value={anchorDate} onChange={(event) => changeAnchor(event.target.value)} />
            </div>
            <div className="history-mode-toggle" role="group" aria-label="History range">
             
              <button type="button" className={mode === "week" ? "active" : ""} onClick={() => changeMode("week")}>{t("hist.week")}</button>
              <button type="button" className={mode === "month" ? "active" : ""} onClick={() => changeMode("month")}>{t("hist.month")}</button>
              <button type="button" className={mode === "year" ? "active" : ""} onClick={() => changeMode("year")}>{t("hist.year")}</button>
            </div>
            <div className="history-stepper">
              <button type="button" onClick={() => moveRange(-1)} aria-label={t("hist.previous")} title={t("hist.previous")}>
                <ChevronLeft size={18} />
              </button>
              <button type="button" onClick={() => moveRange(1)} aria-label={t("hist.next")} title={t("hist.next")}>
                <ChevronRight size={18} />
              </button>
            </div>
            <button type="button" className="btn secondary history-export-btn" onClick={openExportDialog}>
              <Download size={16} />
              {t("hist.export")}
              <ChevronDown size={16} />
            </button>
          </div>

          {(dateFrom || dateTo) && (
            <div className="field history-date-range">
              <label htmlFor="history-date-from">{t("hist.dateFrom")}</label>
              <input
                id="history-date-from"
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(event) => changeDateRange(event.target.value, dateTo)}
              />
              <label htmlFor="history-date-to">{t("hist.dateTo")}</label>
              <input
                id="history-date-to"
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(event) => changeDateRange(dateFrom, event.target.value)}
              />
              <button type="button" className="btn secondary history-date-range-clear" onClick={clearDateRange}>
                {t("hist.clearRange")}
              </button>
            </div>
          )}

          <div className="history-summary">
            <div><strong>{summary.present}</strong><span>{t("hist.present")}</span></div>
            <div><strong>{summary.late}</strong><span>{t("hist.late")}</span></div>
            <div><strong>{summary.absent}</strong><span>{t("hist.absent")}</span></div>
            <div><strong>{summary.permission}</strong><span>{t("hist.permission")}</span></div>
          </div>
        </div>

        <div className="att-card attendance-history-daily attendance-history-combined">
          {isYearLoading && (
            <div className="history-loading-overlay" role="status" aria-live="polite" aria-busy="true">
              <span className="history-loading-spinner" aria-hidden="true" />
              <span className="history-loading-text">{t("hist.loadingYear")}</span>
            </div>
          )}
          <div className="att-card-header">
            <h2 className="att-card-title">
              <BarChart3 size={18} />
              {mode === "year" ? t("hist.monthlyReport") : t("hist.dailyReport")}
              <span className="att-card-count">{chartData.length} {mode === "year" ? t("hist.months") : t("hist.days")}</span>
            </h2>
            <span className="att-card-count" title="Totals across the selected range">
              {dailyReportTotals.present + dailyReportTotals.late + dailyReportTotals.absent + dailyReportTotals.permission} {t("hist.records")}
            </span>
            <label className="history-year-select">
              <span>{t("hist.status")}</span>
              <select
                value={statusFilter}
                onChange={(event) => changeStatusFilter(event.target.value as AttendanceStatus | "all")}
                aria-label={t("hist.status")}
              >
                <option value="all">{t("hist.allStatuses")}</option>
                {ATTENDANCE_STATUSES.map((status) => (
                  <option key={status} value={status}>{statusLabel(status)}</option>
                ))}
              </select>
            </label>
          </div>
          <p className="muted attendance-history-daily-sub">
            {isAllUsersSelected
              ? `${mode === "year" ? t("hist.monthlyAttendance") : t("hist.dailyAttendance")} ${t("hist.acrossAll")} ${dailyReportStaff.length} ${t("hist.users")} · ${formatRange(start, end, mode)}`
              : `${mode === "year" ? t("hist.monthlyAttendance") : t("hist.dailyAttendance")} ${t("hist.for") || ""} ${selectedStaff?.name || currentUser?.name || ""} · ${formatRange(start, end, mode)}`}
          </p>

          <div className="history-chart-legend" role="group" aria-label={t("hist.status")}>
            {historyChartSeries.map((series) => {
              const hidden = hiddenHistorySeries.has(series.key);
              return (
                <button
                  key={series.key}
                  type="button"
                  className={`history-chart-legend-pill${hidden ? " is-hidden" : ""}`}
                  onClick={() => toggleHistorySeries(series.key)}
                  aria-pressed={!hidden}
                  title={series.label}
                >
                  <span className="history-chart-legend-dot" style={{ background: series.color }} />
                  {series.label}
                  <span className="history-chart-legend-total">{series.total}</span>
                </button>
              );
            })}
          </div>

          <div className="attendance-history-daily-chart">
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={chartData} margin={{ top: 12, right: 12, left: -10, bottom: 0 }} barCategoryGap="28%">
                <defs>
                  <linearGradient id="histFillPresent" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" />
                    <stop offset="100%" stopColor="#059669" />
                  </linearGradient>
                  <linearGradient id="histFillLate" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fbbf24" />
                    <stop offset="100%" stopColor="#f59e0b" />
                  </linearGradient>
                  <linearGradient id="histFillAbsent" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fb7185" />
                    <stop offset="100%" stopColor="#f43f5e" />
                  </linearGradient>
                  <linearGradient id="histFillPermission" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#a78bfa" />
                    <stop offset="100%" stopColor="#8b5cf6" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="4 6" stroke="var(--line-light)" vertical={false} />
                <XAxis
                  dataKey="label"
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
                  width={40}
                  tick={{ fontSize: 11, fill: "var(--muted)" }}
                />
                <Tooltip cursor={{ fill: "var(--company-subtle)", radius: 10 }} content={<ChartTooltip />} />
                {visibleHistorySeries.map((series, index) => (
                  <Bar
                    key={series.key}
                    dataKey={series.key}
                    stackId="status"
                    fill={series.fill}
                    name={series.label}
                    stroke="var(--surface)"
                    strokeWidth={1.5}
                    radius={index === visibleHistorySeries.length - 1 ? [6, 6, 0, 0] : [0, 0, 0, 0]}
                    maxBarSize={mode === "day" ? 64 : 42}
                    animationDuration={700}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>

          <DataTable
            wrapClassName={`attendance-history-combined-table-wrap${mode === "year" ? " attendance-history-combined-table-wrap--year" : ""}`}
            className={`attendance-history-table attendance-history-combined-table${canViewAllStaff ? " attendance-history-combined-table--all" : ""}`}
            bodyKey={mode === "year" ? `page-${currentPage}` : "range"}
            bodyClassName={mode === "year" ? "history-page-body" : undefined}
            header={(
                <tr>
                  <th>{t("hist.date")}</th>
                  {/* Privileged views (single selected user AND "All users") share
                      the same responsive table: an Employee column plus the scan
                      times. The old 13-column combined table (daily totals +
                      selected user) overflowed on tablets/laptops. */}
                  {canViewAllStaff && <th>{t("hist.employee")}</th>}
                  <th>{t("hist.morningIn")}</th>
                  <th>{t("hist.lunchOut")}</th>
                  <th>{t("hist.afternoonIn")}</th>
                  <th>{t("hist.endOut")}</th>
                  <th>{t("hist.workingHours")}</th>
                  <th>{t("hist.status")}</th>
                  <th>{t("hist.reasonNote")}</th>
                  {canRequestCorrection && <th>{t("hist.action")}</th>}
                </tr>
            )}
          >
                {combinedRows.map(({ row }) => (
                  <tr key={canViewAllStaff ? `${row.staff?.id || "user"}|${row.date}` : row.date}>
                    <td>
                      <span className="history-date-label">{formatDate(row.date)}</span>
                    </td>
                    {canViewAllStaff && (
                      <td>
                        <span className="history-employee-cell">
                          {row.staff?.photoUrl ? (
                            <Image
                              className="history-person-avatar"
                              src={row.staff.photoUrl}
                              alt={row.staff.name}
                              width={32}
                              height={32}
                            />
                          ) : (
                            <span className="avatar">{row.staff ? getStaffInitials(row.staff.name) : "?"}</span>
                          )}
                          <span className="history-person-meta">
                            <span className="history-person-name">{row.staff?.name || "-"}</span>
                            <span className="history-person-role">
                              {[row.staff?.department, row.staff?.role].filter(Boolean).join(" · ") || "-"}
                            </span>
                          </span>
                        </span>
                      </td>
                    )}
                    <td>{row.record?.morningIn || row.record?.checkIn || "-"}</td>
                    <td>{row.record?.lunchOut || "-"}</td>
                    <td>{row.record?.afternoonIn || "-"}</td>
                    <td>{row.record?.endOut || row.record?.checkOut || "-"}</td>
                    <td>
                      {row.workingHours && row.workingHours.isComplete ? (
                        <span>{formatWorkingHours(row.workingHours.totalMinutes)}</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", minWidth: "8rem" }}>
                        <span className="pill" style={{ background: `${statusColor(row.status)}22`, color: statusColor(row.status) }}>
                          {statusLabel(row.status)}
                        </span>
                        {canEditStatus && row.record && (
                          <select
                            value={row.record.status}
                            disabled={savingStatusId === row.record.id}
                            onChange={(event) => {
                              const record = row.record;
                              if (record) void updateStatus(record, event.target.value as AttendanceStatus);
                            }}
                            aria-label={t("hist.status")}
                            style={{
                              padding: "0.2rem 0.35rem",
                              fontSize: "0.75rem",
                              borderRadius: 6,
                              border: "1px solid var(--border)",
                              background: "var(--surface)",
                              color: statusColor(row.record.status),
                              fontWeight: 600,
                            }}
                          >
                            {ATTENDANCE_STATUSES.map((status) => (
                              <option key={status} value={status}>{statusLabel(status)}</option>
                            ))}
                          </select>
                        )}
                      </div>
                    </td>
                    <td>
                      {row.note ? (
                        <span className="history-note">{row.note}</span>
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    {canRequestCorrection && (
                      <td>
                        {canRequestRowCorrection(row) ? (
                          <button className="btn secondary history-correction-btn" type="button" onClick={() => requestCorrection(row)}>
                            <FilePenLine size={14} />
                            {t("hist.correct")}
                          </button>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {visibleRows.length === 0 && (
                  <tr>
                    <td colSpan={canViewAllStaff ? 9 : 8} className="history-empty-cell">
                      {t("hist.noRecords")}
                    </td>
                  </tr>
                )}
          </DataTable>

          <div className={`attendance-history-mobile-list${mode === "year" ? " attendance-history-mobile-list--year" : ""}`}>
            {visibleRows.map((row) => (
              <article className="mobile-item" key={canViewAllStaff ? `${row.staff?.id || "user"}|${row.date}` : row.date}>
                <div className="mobile-row">
                  <strong>{formatDate(row.date)}</strong>
                  <span className="pill" style={{ background: `${statusColor(row.status)}22`, color: statusColor(row.status) }}>{statusLabel(row.status)}</span>
                </div>
                {canViewAllStaff && row.staff && (
                  <p className="history-mobile-employee">
                    <strong>{row.staff.name}</strong>
                    <span className="muted">
                      {[row.staff.department, row.staff.role].filter(Boolean).join(" · ")}
                    </span>
                  </p>
                )}
                <div className="history-mobile-times">
                  <span><Clock size={13} /> {t("hist.morningIn")}: {row.record?.morningIn || row.record?.checkIn || "-"}</span>
                  <span>{t("hist.lunchOut")}: {row.record?.lunchOut || "-"}</span>
                  <span>{t("hist.afternoonIn")}: {row.record?.afternoonIn || "-"}</span>
                  <span>{t("hist.endOut")}: {row.record?.endOut || row.record?.checkOut || "-"}</span>
                  <span><Clock size={13} /> {t("hist.workingHours")}: {row.workingHours && row.workingHours.isComplete ? formatWorkingHours(row.workingHours.totalMinutes) : "—"}</span>
                </div>
                <p className="history-note">{row.note || "-"}</p>
                {canRequestRowCorrection(row) && (
                  <button className="btn secondary history-correction-btn" type="button" onClick={() => requestCorrection(row)}>
                    <FilePenLine size={14} />
                    {t("hist.requestCorrection")}
                  </button>
                )}
              </article>
            ))}
          </div>

            {mode === "year" && (
            <div className="history-year-toolbar">
              <label className="history-year-select">
                <span>{t("hist.year")}</span>
                <select value={selectedYear} onChange={(event) => selectYear(Number(event.target.value))}>
                  {yearOptions.map((year) => (
                    <option key={year} value={year}>{year}</option>
                  ))}
                </select>
              </label>
              <div className="history-pagination">
                <button
                  type="button"
                  className="history-page-btn"
                  onClick={() => setPage(Math.max(0, currentPage - 1))}
                  disabled={currentPage === 0}
                  aria-label={t("hist.previousPage")}
                  title={t("hist.previousPage")}
                >
                  <ChevronLeft size={18} />
                </button>
                <span className="history-pagination-status">
                  {t("hist.page")} <strong>{currentPage + 1}</strong> {t("dash.of")} {pageCount}
                </span>
                <button
                  type="button"
                  className="history-page-btn"
                  onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
                  disabled={currentPage >= pageCount - 1}
                  aria-label={t("hist.nextPage")}
                  title={t("hist.nextPage")}
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            </div>
          )}

          {mode === "year" && pageCount > 1 && (
            <nav className="history-pagination-pages" aria-label="Report pages">
              {Array.from({ length: pageCount }, (_, index) => (
                <button
                  key={index}
                  type="button"
                  className={`history-page-num${index === currentPage ? " active" : ""}`}
                  aria-current={index === currentPage ? "page" : undefined}
                  onClick={() => setPage(index)}
                >
                  {index + 1}
                </button>
              ))}
            </nav>
          )}

          {mode !== "year" && rows.length > 0 && (
            <div className="history-pagination" style={{ marginTop: "0.85rem", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="history-page-btn"
                onClick={() => setPage(Math.max(0, currentPage - 1))}
                disabled={currentPage === 0}
                aria-label={t("hist.previousPage")}
                title={t("hist.previousPage")}
              >
                <ChevronLeft size={18} />
              </button>
              <span className="history-pagination-status">
                {t("hist.page")} <strong>{currentPage + 1}</strong> {t("dash.of")} {pageCount}
              </span>
              <button
                type="button"
                className="history-page-btn"
                onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
                disabled={currentPage >= pageCount - 1}
                aria-label={t("hist.nextPage")}
                title={t("hist.nextPage")}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          )}
        </div>
      </div>

      {exportOpen && (
        <div className="history-export-modal" role="dialog" aria-modal="true" aria-label="Export attendance report">
          <button type="button" className="history-export-backdrop" aria-label="Close export dialog" onClick={() => setExportOpen(false)} />
          <div className="history-export-dialog">
            <div className="history-export-head">
              <span className="history-export-head-icon" aria-hidden="true"><Download size={20} /></span>
              <div className="history-export-head-copy">
                <h2 className="history-export-title">{t("hist.exportTitle")}</h2>
                <p className="muted history-export-range">{t("hist.viewing")} {formatRange(start, end, mode)}</p>
              </div>
              <button type="button" className="history-export-close" onClick={() => setExportOpen(false)} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className="history-export-body">
              <div className="history-export-field">
                <span className="history-export-label">{t("hist.date")}</span>
                <div className="history-export-dates">
                  <label>
                    <span>From</span>
                    <input type="date" value={exportFrom} max={exportTo || undefined} onChange={(event) => setExportFrom(event.target.value)} />
                  </label>
                  <label>
                    <span>To</span>
                    <input type="date" value={exportTo} min={exportFrom || undefined} onChange={(event) => setExportTo(event.target.value)} />
                  </label>
                </div>
              </div>

              <div className="history-export-field">
                <span className="history-export-label">{t("hist.groupBy")}</span>
                <div className="history-export-seg" role="group" aria-label="Group by">
                  {(["daily", "weekly", "monthly", "yearly"] as const).map((group) => (
                    <button
                      key={group}
                      type="button"
                      className={exportGroup === group ? "active" : ""}
                      onClick={() => setExportGroup(group)}
                    >
                      {t(groupLabelKey[group])}
                    </button>
                  ))}
                </div>
              </div>

              <div className="history-export-field">
                <span className="history-export-label">{t("hist.fileFormat")}</span>
                <div className="history-export-seg" role="group" aria-label="File format">
                  {(["excel", "csv", "pdf"] as const).map((format) => (
                    <button
                      key={format}
                      type="button"
                      className={exportFormat === format ? "active" : ""}
                      onClick={() => setExportFormat(format)}
                    >
                      {format === "excel" ? "Excel" : format.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              {canViewAllStaff && (
                <div className="history-export-field">
                  <span className="history-export-label">{t("hist.usersLabel")}</span>
                  <div className="history-export-seg" role="group" aria-label="Users">
                    <button type="button" className={isAllUsersSelected || exportScope === "all" ? "active" : ""} onClick={() => setExportScope("all")}>
                      {t("hist.allUsersLower")} ({snapshot.staff.length})
                    </button>
                    <button type="button" className={!isAllUsersSelected && exportScope === "selected" ? "active" : ""} disabled={isAllUsersSelected} onClick={() => setExportScope("selected")}>
                      {t("hist.selectedUser")}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="history-export-preview">
              <div className="history-export-preview-item">
                <span className="history-export-preview-value">
                  {exportFrom && exportTo && exportFrom <= exportTo ? exportPeriodCount : "—"}
                </span>
                <span className="history-export-preview-label">{t(groupLabelKey[exportGroup])}</span>
              </div>
              <div className="history-export-preview-item">
                <span className="history-export-preview-value">
                  {isAllUsersSelected || exportScope === "all" ? snapshot.staff.length : 1}
                </span>
                <span className="history-export-preview-label">{t("hist.usersLabel")}</span>
              </div>
              <div className="history-export-preview-item">
                <span className="history-export-preview-value">
                  {exportFormat === "excel" ? "XLSX" : exportFormat.toUpperCase()}
                </span>
                <span className="history-export-preview-label">{t("hist.fileFormat")}</span>
              </div>
            </div>

            {exportFrom && exportTo && exportFrom > exportTo && (
              <p className="history-export-warning">{t("hist.pickRange")}</p>
            )}

            <div className="history-export-actions">
              <button type="button" className="btn secondary" onClick={() => setExportOpen(false)}>{t("hist.cancel")}</button>
              <button
                type="button"
                className="btn primary"
                onClick={handleReportExport}
                disabled={!exportFrom || !exportTo || exportFrom > exportTo}
              >
                <Download size={16} />
                {t("hist.download")} {exportFormat === "excel" ? "Excel" : exportFormat.toUpperCase()}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

