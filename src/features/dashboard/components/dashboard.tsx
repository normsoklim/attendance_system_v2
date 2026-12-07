// src/features/dashboard/components/dashboard.tsx
// Attendance Dashboard & Reports - Module 4
// Implements 4.1 Dashboard summary cards, 4.2 Dashboard charts, 4.3 Attendance table

"use client";

import {
  AlertTriangle,
  CalendarDays,
  ChevronDown,
  ChevronUp,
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
import React, { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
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
  minutesFromTime,
  shouldCountAbsenceForDate,
} from "@/server/modules/attendance/utils/attendanceData";
import type {
  AttendanceRecord,
  AttendanceSnapshot,
} from "@/shared/types";
import { useSession } from "@/app/lib/session-context";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import {
  downloadCsv,
  downloadExcel,
  printStyledTablePdf,
  type ExportRow,
} from "@/features/attendance-history/utils/export";
import { formatDateDisplay } from "@/lib/format/dates";

/*──────────────────────────────────────────────────────────────*/
//  Helpers
/*──────────────────────────────────────────────────────────────*/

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
  };
};

function DonutTooltip({ active, payload }: { active?: boolean; payload?: TooltipDatum[] }) {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  if (!item) return null;
  return (
    <div className="dashboard-tooltip">
      <TooltipRow color={item.color || "#64748b"} label={item.name || ""} value={item.value ?? 0} />
    </div>
  );
}

function LineTooltip({ active, payload }: { active?: boolean; payload?: TooltipDatum[] }) {
  if (!active || !payload?.length) return null;

  // Recharts tooltip payload items have .payload with name/value/color, and xValue at top level
  const xValue = payload[0]?.xValue || payload[0]?.payload?.xValue || "";
  const items = payload.map((p) => ({
    name: p?.payload?.name || p?.name || "Unknown",
    value: p?.payload?.value ?? p?.value ?? 0,
    color: p?.payload?.color || p?.color || "#64748b",
  }));

  return (
    <div className="dashboard-tooltip">
      <p className="dashboard-tooltip-title">{xValue}</p>
      <div className="dashboard-tooltip-rows">
        {items.map((item, index) => (
          <TooltipRow key={`tooltip-${index}-${item.name}`} color={item.color} label={item.name} value={item.value} />
        ))}
      </div>
    </div>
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
}: {
  staffName: string;
  record?: AttendanceRecord;
  selectedDate: string;
  workingHours: WorkingHoursResult | null;
  t: (key: TranslationKey) => string;
}) {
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
            {workingHours && workingHours.isComplete
              ? formatWorkingHours(workingHours.totalMinutes)
              : "—"}
          </span>
        </div>
        <div className="dashboard-expand-item">
          <span className="dashboard-expand-label">{t("dash.lunchBreak")}</span>
          <span className="dashboard-expand-value">
            {workingHours && workingHours.isComplete
              ? formatWorkingHours(workingHours.lunchBreakMinutes)
              : "—"}
          </span>
        </div>
      </div>
      {workingHours && !workingHours.isComplete && (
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
  const { refresh, loading } = useSession();
  const { t } = useLanguage();
  const statusLabel = (status: string) =>
    STATUS_META[status] ? t(STATUS_META[status].labelKey) : status;
  const [activeTime, setActiveTime] = useState(phnomPenhNow());
  const [selectedDate, setSelectedDate] = useState(todayIso());
  const [filterStatus, setFilterStatus] = useState<string | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState<string | null>(null);
  const [departments, setDepartments] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  // Filter the table by the user's computed working hours for the selected day.
  // "all" = no filter, "full" = a complete 8h+ day, "under" = complete but < 8h,
  // "incomplete" = missing one or more scans (working hours not counted).
  const [workingHoursFilter, setWorkingHoursFilter] = useState<"all" | "full" | "under" | "incomplete">("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [expandedStaffId, setExpandedStaffId] = useState<string | null>(null);
  const [profileImage, setProfileImage] = useState<{ src: string; name: string; role: string } | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [departmentDropdownOpen, setDepartmentDropdownOpen] = useState(false);
  const [workingHoursDropdownOpen, setWorkingHoursDropdownOpen] = useState(false);
  const [selectedStat, setSelectedStat] = useState<"present" | "late" | "absent" | "rate" | null>(null);
  const ROWS_PER_PAGE = 10;

  const isToday = selectedDate === todayIso();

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

  const exportHeaders = [
    t("dash.employee"),
    t("dash.department"),
    t("dash.checkIn"),
    t("dash.lunchOut"),
    t("dash.afternoonIn"),
    t("dash.checkOut"),
    t("dash.workingHours"),
    t("dash.status"),
  ];

  function buildExportRows(): ExportRow[] {
    return visibleStaffRows.map(({ staff, record, finalStatus, workingHours }) => [
      staff.name,
      staff.department || "-",
      formatTime(record?.morningIn || record?.checkIn),
      formatTime(record?.lunchOut),
      formatTime(record?.afternoonIn),
      formatTime(record?.endOut || record?.checkOut),
      workingHours && workingHours.isComplete
        ? formatWorkingHours(workingHours.totalMinutes)
        : "-",
      statusLabel(finalStatus),
    ]);
  }

  function exportDashboardCsv() {
    const filename = `attendance-dashboard-${selectedDate}.csv`;
    downloadCsv(filename, [
      [t("dash.title"), formatLongDate(selectedDate)],
      [t("dash.date"), selectedDate],
      [],
      exportHeaders,
      ...buildExportRows(),
    ]);
  }

  function exportDashboardExcel() {
    const filename = `attendance-dashboard-${selectedDate}.xls`;
    downloadExcel(filename, t("dash.title"), [
      [t("dash.title")],
      [formatLongDate(selectedDate)],
      [],
      exportHeaders,
      ...buildExportRows(),
    ]);
  }

  function exportDashboardPdf() {
    const generatedAt = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Phnom_Penh",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date());

    // Totals row: sum the numeric working-hour column, label the rest.
    const totalWorkingMinutes = visibleStaffRows.reduce(
      (sum, { workingHours }) => sum + (workingHours?.isComplete ? workingHours.totalMinutes : 0),
      0
    );
    const totalsRow: ExportRow = [
      "TOTAL",
      "",
      "",
      "",
      "",
      "",
      formatWorkingHours(totalWorkingMinutes),
      `${visibleStaffRows.length} ${t("dash.staff")}`,
    ];

    printStyledTablePdf({
      filename: `attendance-dashboard-${selectedDate}.pdf`,
      kicker: t("dash.eyebrow"),
      title: t("dash.title"),
      subtitle: `${formatLongDate(selectedDate)} · ${visibleStaffRows.length} ${t("dash.staff")}`,
      meta: [
        { label: t("dash.date"), value: formatLongDate(selectedDate) },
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
      numericColumns: [6],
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
  }, [selectedDate, departmentFilter, workingHoursFilter]);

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
        setWorkingHoursDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleDocumentClick);
    return () => document.removeEventListener("mousedown", handleDocumentClick);
  }, [departmentDropdownOpen, workingHoursDropdownOpen]);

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

  // Filter staff by department and search
  const filteredStaff = useMemo(() => {
    return snapshot.staff.filter((staff) => {
      if (departmentFilter && staff.department !== departmentFilter) return false;
      if (searchQuery && !staff.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
      return true;
    });
  }, [snapshot.staff, departmentFilter, searchQuery]);

  // Build calculated rows for the selected date
  const staffCalculatedRows = useMemo(() => {
    return filteredStaff.map((staff) => {
      const record = snapshot.records.find((r) => r.staffId === staff.id && r.date === selectedDate);

      const hasPermission = snapshot.permissions?.some(
        (p) => p.staffId === staff.id && p.status === "approved" && selectedDate >= p.fromDate && selectedDate <= (p.toDate || p.fromDate)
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
        } else if (shouldCountAbsenceForDate(staff, snapshot.records, selectedDate)) {
          finalStatus = "absent";
          noteText = "No check-in";
        }
      }

      // Approved leave (any type) excuses the day — never count working hours.
      const workingHours = (record && !hasPermission) ? calculateWorkingHours(record as AttendanceRecord) : null;

      return {
        staff,
        record,
        finalStatus,
        noteText,
        workingHours,
      };
    });
  }, [filteredStaff, snapshot.records, snapshot.permissions, selectedDate]);

  /*──────────────────────────────────────────*/
  //  Counts for stat cards (4.1)
  /*──────────────────────────────────────────*/

  const counts = {
    // "incomplete" (checked in, day still in progress) counts as present so a
    // staff member who checked in is not left out of the present/attended total.
    present: staffCalculatedRows.filter((row) => row.finalStatus === "present" || row.finalStatus === "joined_event" || row.finalStatus === "incomplete").length,
    late: staffCalculatedRows.filter((row) => row.finalStatus === "late").length,
    early: staffCalculatedRows.filter((row) => row.finalStatus === "early").length,
    absent: staffCalculatedRows.filter((row) => row.finalStatus === "absent").length,
    permission: staffCalculatedRows.filter((row) => row.finalStatus === "permission").length,
    joined_event: staffCalculatedRows.filter((row) => row.finalStatus === "joined_event").length,
    none: staffCalculatedRows.filter((row) => row.finalStatus === "-").length,
  };

  const totalStaff = staffCalculatedRows.length;
  const checkedIn = counts.present + counts.late + counts.early;
  // Attendance Rate = Present / Expected × 100
  // Expected = total staff minus weekends/holidays minus approved leave
  const expectedEmployees = totalStaff; // Simplified: all staff are expected
  const attendanceRate = expectedEmployees > 0 ? Math.round((checkedIn / expectedEmployees) * 100) : 0;

  /*──────────────────────────────────────────*/
  //  Chart data (4.2)
  /*──────────────────────────────────────────*/

  // Attendance Overview: Present, Absent, Late
  const overviewChartData = [
    { name: t("dash.present"), value: counts.present, color: "#059669" },
    { name: t("dash.absent"), value: counts.absent, color: "#dc2626" },
    { name: t("dash.late"), value: counts.late, color: "#d97706" },
    { name: t("dash.joinedEvent"), value: counts.joined_event, color: "#0369a1" },
  ].filter((item) => item.value > 0);

  // Attendance Trend: last 7 days
  const trendData = useMemo(() => {
    return Array.from({ length: 7 }, (_, index) => {
      const date = addDays(selectedDate, index - 6);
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

      return {
        date: date.slice(5),
        Present: presentCount,
        Late: lateCount,
        Absent: absentCount,
        Permission: approvedPermissions.length,
        "Joined Event": joinedEventCount,
      };
    });
  }, [selectedDate, snapshot.permissions, snapshot.records]);

  const trendSeries: { key: string; labelKey: TranslationKey; color: string }[] = [
    { key: "Present", labelKey: "dash.present", color: "#059669" },
    { key: "Late", labelKey: "dash.late", color: "#d97706" },
    { key: "Absent", labelKey: "dash.absent", color: "#dc2626" },
    { key: "Permission", labelKey: "dash.permission", color: "#7c3aed" },
    { key: "Joined Event", labelKey: "dash.joinedEvent", color: "#0369a1" },
  ];

  // Attendance Distribution: percentage of Present, Absent, Late, On Leave
  const distributionChartData = [
    { name: t("dash.present"), value: counts.present, color: "#059669" },
    { name: t("dash.absent"), value: counts.absent, color: "#dc2626" },
    { name: t("dash.late"), value: counts.late, color: "#d97706" },
    { name: t("dash.permission"), value: counts.permission, color: "#7c3aed" },
    { name: t("dash.joinedEvent"), value: counts.joined_event, color: "#0369a1" },
  ].filter((item) => item.value > 0);

  /*──────────────────────────────────────────*/
  //  Table data with filtering, sorting, pagination (4.3)
  /*──────────────────────────────────────────*/

  const visibleStaffRows = useMemo(() => {
    return staffCalculatedRows.filter(({ finalStatus, workingHours }) => {
      // Status chip filter first.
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

      // Working-hours filter.
      const minutes = workingHours?.totalMinutes ?? 0;
      if (workingHoursFilter === "full") {
        return !!workingHours?.isComplete && minutes >= 480;
      }
      if (workingHoursFilter === "under") {
        return !!workingHours?.isComplete && minutes < 480;
      }
      if (workingHoursFilter === "incomplete") {
        return !!workingHours && !workingHours.isComplete;
      }
      return true;
    });
  }, [staffCalculatedRows, filterStatus, workingHoursFilter]);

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
  }, [selectedStat, staffCalculatedRows]);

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
            {formatLongDate(selectedDate)} · {t("dash.subtitle")}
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
          sub={`${counts.present} ${t("dash.of")} ${totalStaff} ${t("dash.staffPresent")}`}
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
        
        {/* Attendance Trend - Larger chart spanning full width */}
        <article className="card dashboard-chart-card trend-chart-large">
          <div className="chart-card-header">
            <h2 className="section-title">{t("dash.trendTitle")}</h2>
            <p className="muted">{t("dash.trendSub")}</p>
          </div>
          <div className="dashboard-chart-box trend-chart-box">
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={trendData} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip content={<LineTooltip />} />
                {trendSeries.map((series) => (
                  <Line
                    key={series.key}
                    type="monotone"
                    dataKey={series.key}
                    stroke={series.color}
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                    activeDot={{ r: 5 }}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="dashboard-chart-legend">
            {trendSeries.map((item) => (
              <span key={item.key}>
                <i style={{ background: item.color }} />
                {t(item.labelKey)}
              </span>
            ))}
          </div>
        </article>

        {/* Attendance Overview - Larger */}
        <article className="card dashboard-chart-card overview-chart-large">
          <div className="chart-card-header">
            <h2 className="section-title">{t("dash.overviewTitle")}</h2>
            <p className="muted">{t("dash.overviewSub")} {isToday ? t("dash.today") : selectedDate}.</p>
          </div>
          <div className="dashboard-chart-box dashboard-donut-box overview-chart-box">
            {overviewChartData.length === 0 ? (
              <p className="dashboard-chart-empty">{t("dash.noData")}</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={200}>
                  <PieChart>
                    <Pie
                      data={overviewChartData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={64}
                      outerRadius={100}
                      paddingAngle={3}
                      strokeWidth={0}
                    >
                      {overviewChartData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<DonutTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="dashboard-donut-center">
                  <strong>{checkedIn}</strong>
                  <span>{t("dash.of")} {totalStaff} {t("dash.checkedIn")}</span>
                </div>
              </>
            )}
          </div>
          <div className="dashboard-chart-legend">
            {overviewChartData.map((item) => (
              <span key={item.name}>
                <i style={{ background: item.color }} />
                {item.name}
              </span>
            ))}
          </div>
        </article>
        {/* Attendance Distribution - Polar Area Chart - Larger */}
        <article className="card dashboard-chart-card distribution-chart-large">
          <div className="chart-card-header">
            <h2 className="section-title">{t("dash.distributionTitle")}</h2>
            <p className="muted">{t("dash.distributionSub")}</p>
          </div>
          <div className="dashboard-chart-box dashboard-donut-box distribution-chart-box">
            {distributionChartData.length === 0 ? (
              <p className="dashboard-chart-empty">{t("dash.noData")}</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={200}>
                  <PieChart>
                    <Pie
                      data={distributionChartData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={0}
                      outerRadius={90}
                      paddingAngle={2}
                      strokeWidth={0}
                    >
                      {distributionChartData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<DonutTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="dashboard-donut-center">
                  <strong>{totalStaff}</strong>
                  <span>{t("dash.totalStaff")}</span>
                </div>
              </>
            )}
          </div>
          <div className="dashboard-chart-legend">
            {distributionChartData.map((item) => {
              const total = distributionChartData.reduce((sum, d) => sum + d.value, 0);
              const pct = total > 0 ? Math.round((item.value / total) * 100) : 0;
              return (
                <span key={item.name}>
                  <i style={{ background: item.color }} />
                  {item.name} {pct}%
                </span>
              );
            })}
          </div>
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
              {paginatedRows.length} {t("dash.of")} {visibleStaffRows.length} {t("dash.staff")} · {t("dash.page")} {currentPage} {t("dash.of")} {totalPages}
            </p>
          </div>
        </div>

        <div className="table-wrap dashboard-attendance-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t("dash.employee")}</th>
                <th>{t("dash.department")}</th>
                <th>{t("dash.checkIn")}</th>
                <th>{t("dash.lunchOut")}</th>
                <th>{t("dash.afternoonIn")}</th>
                <th>{t("dash.checkOut")}</th>
                <th>{t("dash.workingHours")}</th>
                <th>{t("dash.status")}</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRows.map(({ staff, record, finalStatus, workingHours }) => {
                const isExpanded = expandedStaffId === staff.id;
                return (
                  <React.Fragment key={staff.id}>
                    <tr
                      className="dashboard-row-clickable"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedStaffId(isExpanded ? null : staff.id)}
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
                            {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          </span>
                        </div>
                      </td>
                      <td>{staff.department}</td>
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
                      <td>
                        {workingHours && workingHours.isComplete ? (
                          <span>{formatWorkingHours(workingHours.totalMinutes)}</span>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                      <td>
                        <span className={`pill ${finalStatus !== "-" ? statusClass(finalStatus) : "pending"}`}>
                          {statusLabel(finalStatus)}
                        </span>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={8} className="dashboard-expand-cell">
                          <StaffDetailPanel
                            staffName={staff.name}
                            record={record}
                            selectedDate={selectedDate}
                            workingHours={workingHours}
                            t={t}
                          />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {paginatedRows.length === 0 && (
                <tr>
                  <td colSpan={8}>
                    <DashboardEmptyState message={t("dash.noData")} />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* 4.3 Attendance Table — mobile card list (shown instead of the table on small screens) */}
        <div className="dashboard-attendance-mobile-list">
          {paginatedRows.length === 0 && <DashboardEmptyState message={t("dash.noData")} />}
          {paginatedRows.map(({ staff, record, finalStatus, workingHours }) => {
            const isExpanded = expandedStaffId === staff.id;
            return (
              <article
                key={staff.id}
                className={`dashboard-attendance-mobile-card${isExpanded ? " is-expanded" : ""}`}
                role="button"
                tabIndex={0}
                aria-expanded={isExpanded}
                onClick={() => setExpandedStaffId(isExpanded ? null : staff.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setExpandedStaffId(isExpanded ? null : staff.id);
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
                    <span className={`pill ${finalStatus !== "-" ? statusClass(finalStatus) : "pending"}`}>
                      {statusLabel(finalStatus)}
                    </span>
                    <span className="dashboard-mobile-chevron" aria-hidden="true">
                      {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </span>
                  </div>
                </div>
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
                      {workingHours && workingHours.isComplete
                        ? formatWorkingHours(workingHours.totalMinutes)
                        : "—"}
                    </strong>
                  </div>
                </div>
                {record?.morningIn && isLate(record.morningIn) && (
                  <p className="alert-inline dashboard-late-note dashboard-mobile-late-note">
                    {t("dash.late")} {getLateMinutes(record.morningIn)} {t("dash.min")}
                  </p>
                )}
                {isExpanded && (
                  <div className="dashboard-mobile-details">
                    <StaffDetailPanel
                      staffName={staff.name}
                      record={record}
                      selectedDate={selectedDate}
                      workingHours={workingHours}
                      t={t}
                    />
                  </div>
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
                  {formatLongDate(selectedDate)}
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
                  {statDetailRows.map(({ staff, record, finalStatus }) => (
                    <li key={staff.id} className="stat-detail-item">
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
                          {formatTime(record?.morningIn || record?.checkIn)}
                        </span>
                      </div>
                    </li>
                  ))}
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

