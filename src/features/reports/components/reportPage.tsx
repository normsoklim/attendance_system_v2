// src/features/reports/components/reportPage.tsx
// Attendance Reports - Module 4.4
// Implements Daily, Weekly, and Monthly reports with Excel/PDF export

"use client";

import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Download,
  Filter,
  FileSpreadsheet,
  FileText,
  ChevronDown,
  X,
  Users,
  TrendingUp,
} from "lucide-react";
import Image from "next/image";
import React, { useEffect, useMemo, useState } from "react";
import {
  calculateWorkingHours,
  formatWorkingHours,
} from "@/server/modules/attendance/utils/workingHours";
import {
  getStaffInitials,
  minutesFromTime,
  shouldCountAbsenceForDate,
} from "@/server/modules/attendance/utils/attendanceData";
import type {
  AttendanceRecord,
  AttendanceSnapshot,
  StaffMember,
} from "@/shared/types";
import { LEAVE_TYPE_LABELS } from "@/shared/types";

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

function isWeekend(dateStr: string): boolean {
  const day = parseIsoDate(dateStr).toLocaleDateString("en-US", { weekday: "long" });
  return day === "Saturday" || day === "Sunday";
}

function statusClass(status: string) {
  return status.replace(/\s+/g, "-");
}

function leaveTypeLabel(lt?: string) {
  if (!lt) return "";
  return LEAVE_TYPE_LABELS[lt as keyof typeof LEAVE_TYPE_LABELS] || lt;
}

const STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  present: { label: "Present", color: "#059669", bg: "#d1fae5" },
  late: { label: "Late", color: "#b45309", bg: "#fef3c7" },
  early: { label: "Early Out", color: "#1d4ed8", bg: "#dbeafe" },
  absent: { label: "Absent", color: "#b91c1c", bg: "#fee2e2" },
  permission: { label: "On Leave", color: "#6d28d9", bg: "#ede9fe" },
  pending: { label: "No Check-In", color: "#475569", bg: "#f1f5f9" },
  joined_event: { label: "Joined Event", color: "#0369a1", bg: "#e0f2fe" },
};

/*──────────────────────────────────────────────────────────────*/
//  CSV Export
/*──────────────────────────────────────────────────────────────*/

function downloadCsv(filename: string, rows: (string | number)[][]) {
  try {
    const csv = rows.map((r) => r.map((cell) => `"` + String(cell).replace(/"/g, '""') + `"`).join(",")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 100);
  } catch (err) {
    console.error("CSV export failed:", err);
    alert("Failed to export CSV. Please try again.");
  }
}

/*──────────────────────────────────────────────────────────────*/
//  PDF Export (print-based)
/*──────────────────────────────────────────────────────────────*/

function escapeHtml(value: string | number) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function printPdf(filename: string, title: string, subtitle: string, headers: string[], rows: (string | number)[][], meta?: Record<string, string>) {
  try {
    const printWindow = window.open("about:blank", "_blank", "width=1200,height=800");
    if (!printWindow) {
      alert("Popup blocked by your browser. Please allow popups for this site and try exporting PDF again.");
      return;
    }

    const bodyRows = rows.map((row) => (
      `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`
    )).join("");

    const metaHtml = meta
      ? Object.entries(meta).map(([k, v]) => `<div><strong>${escapeHtml(k)}</strong>${escapeHtml(v)}</div>`).join("")
      : "";

    printWindow.document.write(`<!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>${escapeHtml(filename)}</title>
          <style>
            * { box-sizing: border-box; }
            html, body { margin: 0; padding: 0; }
            body {
              font-family: "Inter", "Segoe UI", Arial, sans-serif;
              color: #14211d;
              font-size: 12px;
              line-height: 1.5;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .sheet { padding: 8px 10px 24px; }
            .brand {
              display: flex;
              align-items: center;
              justify-content: space-between;
              gap: 16px;
              padding: 18px 22px;
              border-radius: 14px;
              background: linear-gradient(135deg, #073b2b 0%, #086444 56%, #0a8a5a 100%);
              color: #ffffff;
            }
            .brand-copy { min-width: 0; }
            .brand-kicker {
              font-size: 9px;
              font-weight: 700;
              letter-spacing: 0.16em;
              text-transform: uppercase;
              color: rgba(255, 255, 255, 0.7);
              margin: 0 0 4px;
            }
            .brand-title { margin: 0; font-size: 19px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.2; }
            .brand-sub { margin: 4px 0 0; font-size: 11px; color: rgba(255, 255, 255, 0.72); }
            .brand-mark {
              flex-shrink: 0;
              width: 40px;
              height: 40px;
              border-radius: 12px;
              background: rgba(255, 255, 255, 0.15);
              border: 1px solid rgba(255, 255, 255, 0.22);
              display: grid;
              place-items: center;
              font-weight: 800;
              font-size: 12px;
              letter-spacing: -0.02em;
            }
            .meta {
              display: grid;
              grid-template-columns: repeat(4, 1fr);
              gap: 8px;
              margin: 16px 0;
            }
            .meta div {
              border: 1px solid #e2ebe7;
              background: #f6faf8;
              padding: 9px 11px;
              border-radius: 10px;
            }
            .meta strong {
              display: block;
              font-size: 9px;
              font-weight: 700;
              letter-spacing: 0.06em;
              text-transform: uppercase;
              color: #6a7f76;
              margin-bottom: 4px;
            }
            .meta span { font-size: 12px; font-weight: 700; color: #14211d; font-variant-numeric: tabular-nums; }
            .table-shell { border: 1px solid #e2ebe7; border-radius: 12px; overflow: hidden; }
            table { width: 100%; border-collapse: collapse; font-size: 11px; }
            thead th {
              background: #0b6b4f;
              color: #ffffff;
              font-weight: 700;
              text-align: left;
              padding: 9px 11px;
              font-size: 10px;
              letter-spacing: 0.03em;
              text-transform: uppercase;
            }
            tbody td { padding: 8px 11px; border-top: 1px solid #eef3f1; vertical-align: top; }
            tbody tr:nth-child(even) { background: #f7fbf9; }
            .footer {
              margin-top: 18px;
              display: flex;
              justify-content: space-between;
              font-size: 9px;
              color: #9aa8a2;
              border-top: 1px solid #eef3f1;
              padding-top: 8px;
            }
            @page { size: A4 landscape; margin: 12mm; }
          </style>
        </head>
        <body>
          <div class="sheet">
            <div class="brand">
              <div class="brand-copy">
                <p class="brand-kicker">Attendance Report</p>
                <h1 class="brand-title">${escapeHtml(title)}</h1>
                ${subtitle ? `<p class="brand-sub">${escapeHtml(subtitle)}</p>` : ""}
              </div>
              <div class="brand-mark">QR</div>
            </div>
            <div class="meta">${metaHtml}</div>
            <div class="table-shell">
              <table>
                <thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead>
                <tbody>${bodyRows}</tbody>
              </table>
            </div>
            <div class="footer">
              <span>Generated by QR Code Attendance System</span>
              <span>${escapeHtml(new Date().toLocaleString("en-GB"))}</span>
            </div>
          </div>
          <script>
            window.onload = () => {
              window.print();
              window.onafterprint = () => window.close();
            };
          </script>
        </body>
      </html>`);
    printWindow.document.close();
  } catch (err) {
    console.error("PDF export failed:", err);
    alert("Failed to export PDF. Please try again.");
  }
}

/*──────────────────────────────────────────────────────────────*/
//  Excel Export (CSV-based with .xlsx extension hint)
/*──────────────────────────────────────────────────────────────*/

function downloadExcel(filename: string, rows: (string | number)[][], sheetName: string = "Report") {
  try {
    const csv = rows.map((r) => r.map((cell) => `"` + String(cell).replace(/"/g, '""') + `"`).join(",")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 100);
  } catch (err) {
    console.error("Excel export failed:", err);
    alert("Failed to export Excel. Please try again.");
  }
}

/*──────────────────────────────────────────────────────────────*/
//  StatCardRow helper type
/*──────────────────────────────────────────────────────────────*/

type StatCardRow = {
  label: string;
  value: string | number;
  icon: React.ElementType;
  color: string;
};

/*──────────────────────────────────────────────────────────────*/
//  Main Report Page
/*──────────────────────────────────────────────────────────────*/

type ReportType = "daily" | "weekly" | "monthly";

export default function ReportPage({ snapshot }: { snapshot: AttendanceSnapshot }) {
  const [reportType, setReportType] = useState<ReportType>("monthly");
  const [selectedDate, setSelectedDate] = useState(todayIso());
  const [selectedMonth, setSelectedMonth] = useState(todayIso().slice(0, 7));
  const [filterStatus, setFilterStatus] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState<string | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<"excel" | "csv" | "pdf">("excel");
  const [profileImage, setProfileImage] = useState<{ src: string; name: string; role: string } | null>(null);

  // Close the export dialog on Escape for a keyboard-friendly, professional feel.
  useEffect(() => {
    if (!exportModalOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setExportModalOpen(false);
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [exportModalOpen]);

  const reportTypeLabel =
    reportType === "daily" ? "Daily" : reportType === "weekly" ? "Weekly" : "Monthly";

  const departments = useMemo(() => {
    const deptSet = new Set(snapshot.staff.map((s) => s.department).filter(Boolean));
    return Array.from(deptSet).sort();
  }, [snapshot.staff]);

  const monthOptions = useMemo(() => {
    const monthSet = new Set<string>();
    snapshot.records.forEach((r) => {
      if (r.date) monthSet.add(r.date.slice(0, 7));
    });
    snapshot.permissions.forEach((p) => {
      if (p.fromDate) monthSet.add(p.fromDate.slice(0, 7));
    });
    const now = new Date();
    const currentYear = now.getFullYear();
    for (let m = 1; m <= 12; m++) {
      monthSet.add(`${currentYear}-${String(m).padStart(2, "0")}`);
    }
    return Array.from(monthSet)
      .sort((a, b) => b.localeCompare(a))
      .map((value) => {
        const [year, month] = value.split("-").map(Number);
        const d = new Date(year, month - 1, 1);
        const label = d.toLocaleString("en-US", { month: "long", year: "numeric" });
        return { value, label };
      });
  }, [snapshot.records, snapshot.permissions]);

  const monthLabel = monthOptions.find((m) => m.value === selectedMonth)?.label || selectedMonth;

  /*──────────────────────────────────────────*/
  //  Daily Report Data
  /*──────────────────────────────────────────*/

  const dailyReport = useMemo(() => {
    const dateRecords = snapshot.records.filter((r) => r.date === selectedDate);
    const staffRows = snapshot.staff.map((staff) => {
      const record = dateRecords.find((r) => r.staffId === staff.id);
      const hasPermission = snapshot.permissions?.some(
        (p) => p.staffId === staff.id && p.status === "approved" && selectedDate >= p.fromDate && selectedDate <= (p.toDate || p.fromDate)
      );

      let finalStatus = record?.status || "-";
      let noteText = record?.note || "No scan yet";

      // A "joined event" / half-day record is an excused working day (no check-in
      // required) and must never be overridden to "absent".
      const isExcusedStatus =
        record?.status === "joined_event" || record?.status === "half_day";

      if (!record?.checkIn && !isExcusedStatus) {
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

      return { staff, record, finalStatus, noteText, workingHours };
    });

    const present = staffRows.filter((r) => r.finalStatus === "present" || r.finalStatus === "joined_event").length;
    const late = staffRows.filter((r) => r.finalStatus === "late").length;
    const absent = staffRows.filter((r) => r.finalStatus === "absent").length;
    const permission = staffRows.filter((r) => r.finalStatus === "permission").length;
    const totalWorkingMinutes = staffRows.reduce((sum, r) => sum + (r.workingHours?.totalMinutes || 0), 0);

    return {
      date: selectedDate,
      staffRows,
      present,
      late,
      absent,
      permission,
      totalStaff: staffRows.length,
      totalWorkingMinutes,
      totalWorkingHours: totalWorkingMinutes / 60,
      attendanceRate: staffRows.length > 0 ? Math.round(((present + late) / staffRows.length) * 100) : 0,
    };
  }, [selectedDate, snapshot.staff, snapshot.records, snapshot.permissions]);

  /*──────────────────────────────────────────*/
  //  Weekly Report Data
  /*──────────────────────────────────────────*/

  const weeklyReport = useMemo(() => {
    const selected = parseIsoDate(selectedDate);
    const dayOfWeek = selected.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(selected);
    monday.setDate(selected.getDate() + mondayOffset);

    const days = [];
    for (let i = 0; i < 7; i++) {
      const day = new Date(monday);
      day.setDate(monday.getDate() + i);
      const dateStr = toIsoDate(day);
      const dayRecords = snapshot.records.filter((r) => r.date === dateStr);

      const staffRows = snapshot.staff.map((staff) => {
        const record = dayRecords.find((r) => r.staffId === staff.id);
        const hasPermission = snapshot.permissions?.some(
          (p) => p.staffId === staff.id && p.status === "approved" && dateStr >= p.fromDate && dateStr <= (p.toDate || p.fromDate)
        );

        let finalStatus = record?.status || "-";
        // Joined-event / half-day days are excused working days, never absent.
        const isExcusedStatus =
          record?.status === "joined_event" || record?.status === "half_day";
        if (!record?.checkIn && !isExcusedStatus) {
          if (hasPermission) {
            finalStatus = "permission";
          } else if (shouldCountAbsenceForDate(staff, snapshot.records, dateStr)) {
            finalStatus = "absent";
          }
        }

        // Approved leave (any type) excuses the day — never count working hours.
        const workingHours = (record && !hasPermission) ? calculateWorkingHours(record as AttendanceRecord) : null;

        return { staff, record, finalStatus, workingHours };
      });

      const present = staffRows.filter((r) => r.finalStatus === "present" || r.finalStatus === "joined_event").length;
      const late = staffRows.filter((r) => r.finalStatus === "late").length;
      const absent = staffRows.filter((r) => r.finalStatus === "absent").length;
      const permission = staffRows.filter((r) => r.finalStatus === "permission").length;

      days.push({
        date: dateStr,
        label: day.toLocaleDateString("en-US", { weekday: "short" }),
        fullLabel: formatLongDate(dateStr),
        isWeekend: isWeekend(dateStr),
        staffRows,
        present,
        late,
        absent,
        permission,
        totalStaff: staffRows.length,
      });
    }

    return {
      weekStart: toIsoDate(monday),
      weekEnd: toIsoDate(new Date(monday.getDate() + 6)),
      days,
      totalPresent: days.reduce((sum, d) => sum + d.present, 0),
      totalLate: days.reduce((sum, d) => sum + d.late, 0),
      totalAbsent: days.reduce((sum, d) => sum + d.absent, 0),
      totalPermission: days.reduce((sum, d) => sum + d.permission, 0),
    };
  }, [selectedDate, snapshot.staff, snapshot.records, snapshot.permissions]);

  /*──────────────────────────────────────────*/
  //  Monthly Report Data
  /*──────────────────────────────────────────*/

  const monthlyReport = useMemo(() => {
    const [year, month] = selectedMonth.split("-").map(Number);
    const endDate = new Date(year, month, 0);
    const totalDaysInMonth = endDate.getDate();

    let workingDays = 0;
    for (let d = 1; d <= totalDaysInMonth; d++) {
      const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (!isWeekend(dateStr)) workingDays++;
    }

    const staffStats = snapshot.staff.map((staff) => {
      const staffRecords = snapshot.records.filter(
        (r) => r.staffId === staff.id && r.date?.startsWith(selectedMonth)
      );
      const approvedPermissions = snapshot.permissions.filter(
        (p) => p.staffId === staff.id && p.status === "approved" && p.fromDate?.startsWith(selectedMonth)
      );

      let presentDays = 0;
      let absentDays = 0;
      let lateDays = 0;
      let totalWorkingMinutes = 0;

      const presentDates = new Set<string>();
      // Joined-event / half-day days are excused working days (no check-in) and
      // must never be counted as absent.
      const excusedDates = new Set<string>();
      staffRecords.forEach((r) => {
        if (r.status === "joined_event" || r.status === "half_day") {
          excusedDates.add(r.date);
        }
        if (r.checkIn) {
          presentDates.add(r.date);
          if (r.status === "late" || r.note?.startsWith("Late") || r.note?.startsWith("in-Late")) {
            lateDays++;
          }
          // Approved leave (any type) excuses the day — never count working hours.
          const hadApprovedLeave = approvedPermissions.some(
            (p) => r.date >= p.fromDate && r.date <= (p.toDate || p.fromDate)
          );
          if (!hadApprovedLeave) {
            const wh = calculateWorkingHours(r as AttendanceRecord);
            totalWorkingMinutes += wh.totalMinutes;
          }
        }
      });
      presentDays = presentDates.size;

      for (let d = 1; d <= totalDaysInMonth; d++) {
        const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        if (isWeekend(dateStr)) continue;
        if (presentDates.has(dateStr)) continue;
        if (excusedDates.has(dateStr)) continue;
        const hadApprovedLeave = approvedPermissions.some(
          (p) => dateStr >= p.fromDate && dateStr <= (p.toDate || p.fromDate)
        );
        if (!hadApprovedLeave && shouldCountAbsenceForDate(staff, snapshot.records, dateStr)) {
          absentDays++;
        }
      }

      const permissionDays = approvedPermissions.reduce((sum, p) => sum + (p.days || 0), 0);
      const totalTracked = presentDays + absentDays;
      const attendanceRate = totalTracked > 0 ? Math.min(100, Math.round((presentDays / totalTracked) * 100)) : 0;

      return {
        staff,
        presentDays,
        absentDays,
        lateDays,
        permissionDays,
        totalWorkingMinutes,
        totalWorkingHours: totalWorkingMinutes / 60,
        attendanceRate,
      };
    });

    const totals = {
      totalWorkingDays: workingDays,
      totalPresentDays: staffStats.reduce((s, r) => s + r.presentDays, 0),
      totalAbsentDays: staffStats.reduce((s, r) => s + r.absentDays, 0),
      totalLateDays: staffStats.reduce((s, r) => s + r.lateDays, 0),
      totalWorkingHours: staffStats.reduce((s, r) => s + r.totalWorkingHours, 0),
      totalApprovedLeaveDays: staffStats.reduce((s, r) => s + r.permissionDays, 0),
      averageAttendanceRate:
        staffStats.length > 0
          ? Math.round(staffStats.reduce((s, r) => s + r.attendanceRate, 0) / staffStats.length)
          : 0,
    };

    return {
      month: selectedMonth,
      monthLabel,
      totalDaysInMonth,
      workingDays,
      staffStats,
      totals,
    };
  }, [selectedMonth, snapshot.staff, snapshot.records, snapshot.permissions]);

  /*──────────────────────────────────────────*/
  //  Export Handlers
  /*──────────────────────────────────────────────────────────────*/

  // Human-readable range label for the current report selection.
  const reportRangeLabel =
    reportType === "daily"
      ? formatLongDate(selectedDate)
      : reportType === "weekly"
        ? `${weeklyReport.weekStart} to ${weeklyReport.weekEnd}`
        : monthLabel;

  function handleExport(format: "csv" | "pdf" | "excel") {
    setExportModalOpen(false);
    const companyName = "QR Code Attendance System";

    if (reportType === "daily") {
      const { date, staffRows, present, late, absent, permission, totalWorkingHours, attendanceRate } = dailyReport;
      const headers = ["Employee", "Department", "Check-In", "Lunch Out", "Afternoon In", "Check-Out", "Working Hours", "Status"];
      const rows = staffRows.map(({ staff, record, finalStatus, workingHours }) => [
        staff.name,
        staff.department,
        formatTime(record?.morningIn || record?.checkIn),
        formatTime(record?.lunchOut),
        formatTime(record?.afternoonIn),
        formatTime(record?.endOut || record?.checkOut),
        workingHours && workingHours.isComplete ? formatWorkingHours(workingHours.totalMinutes) : "-",
        STATUS_META[finalStatus]?.label || finalStatus,
      ]);

      const summary = [
        ["Daily Attendance Report", date],
        ["Company", companyName],
        ["Total Staff", dailyReport.totalStaff],
        ["Present", present],
        ["Late", late],
        ["Absent", absent],
        ["On Leave", permission],
        ["Total Working Hours", totalWorkingHours.toFixed(2)],
        ["Attendance Rate", `${attendanceRate}%`],
        [],
        ...[headers, ...rows],
      ];

      if (format === "excel") {
        downloadExcel(`daily-report-${date}.xlsx`, summary);
      } else if (format === "pdf") {
        printPdf(
          `daily-report-${date}.pdf`,
          `Daily Attendance Report - ${formatLongDate(date)}`,
          `Company: ${companyName}`,
          headers,
          rows,
          {
            Date: date,
            "Total Staff": String(dailyReport.totalStaff),
            Present: String(present),
            Late: String(late),
            Absent: String(absent),
            "On Leave": String(permission),
            "Total Working Hours": totalWorkingHours.toFixed(2),
            "Attendance Rate": `${attendanceRate}%`,
          }
        );
      } else {
        downloadCsv(`daily-report-${date}.csv`, summary);
      }
    } else if (reportType === "weekly") {
      const { days, totalPresent, totalLate, totalAbsent, totalPermission, weekStart, weekEnd } = weeklyReport;
      const headers = ["Date", "Day", "Present", "Late", "Absent", "On Leave", "Total Staff"];
      const rows = days.map((d) => [
        d.fullLabel,
        d.label,
        d.present,
        d.late,
        d.absent,
        d.permission,
        d.totalStaff,
      ]);

      const summary = [
        ["Weekly Attendance Report", `${weekStart} to ${weekEnd}`],
        ["Company", companyName],
        ["Total Present", totalPresent],
        ["Total Late", totalLate],
        ["Total Absent", totalAbsent],
        ["Total On Leave", totalPermission],
        [],
        ...[headers, ...rows],
      ];

      if (format === "excel") {
        downloadExcel(`weekly-report-${weekStart}-to-${weekEnd}.xlsx`, summary);
      } else if (format === "pdf") {
        printPdf(
          `weekly-report-${weekStart}.pdf`,
          `Weekly Attendance Report - ${weekStart} to ${weekEnd}`,
          `Company: ${companyName}`,
          headers,
          rows,
          {
            "Week Start": weekStart,
            "Week End": weekEnd,
            "Total Present": String(totalPresent),
            "Total Late": String(totalLate),
            "Total Absent": String(totalAbsent),
            "Total On Leave": String(totalPermission),
          }
        );
      } else {
        downloadCsv(`weekly-report-${weekStart}.csv`, summary);
      }
    } else {
      const { staffStats, totals, monthLabel } = monthlyReport;
      const headers = ["Employee", "Department", "Present Days", "Absent Days", "Late Days", "Leave Days", "Working Hours", "Attendance Rate"];
      const rows = staffStats.map(({ staff, presentDays, absentDays, lateDays, permissionDays, totalWorkingHours, attendanceRate }) => [
        staff.name,
        staff.department,
        presentDays,
        absentDays,
        lateDays,
        permissionDays,
        totalWorkingHours.toFixed(2),
        `${attendanceRate}%`,
      ]);

      const summary = [
        ["Monthly Attendance Report", monthLabel],
        ["Company", companyName],
        ["Total Working Days", totals.totalWorkingDays],
        ["Total Present Days", totals.totalPresentDays],
        ["Total Absent Days", totals.totalAbsentDays],
        ["Total Late Days", totals.totalLateDays],
        ["Total Working Hours", totals.totalWorkingHours.toFixed(2)],
        ["Total Approved Leave Days", totals.totalApprovedLeaveDays],
        ["Average Attendance Rate", `${totals.averageAttendanceRate}%`],
        [],
        ...[headers, ...rows],
      ];

      if (format === "excel") {
        downloadExcel(`monthly-report-${selectedMonth}.xlsx`, summary);
      } else if (format === "pdf") {
        printPdf(
          `monthly-report-${selectedMonth}.pdf`,
          `Monthly Attendance Report - ${monthLabel}`,
          `Company: ${companyName}`,
          headers,
          rows,
          {
            Month: monthLabel,
            "Total Working Days": String(totals.totalWorkingDays),
            "Total Present Days": String(totals.totalPresentDays),
            "Total Absent Days": String(totals.totalAbsentDays),
            "Total Late Days": String(totals.totalLateDays),
            "Total Working Hours": totals.totalWorkingHours.toFixed(2),
            "Total Approved Leave Days": String(totals.totalApprovedLeaveDays),
            "Average Attendance Rate": `${totals.averageAttendanceRate}%`,
          }
        );
      } else {
        downloadCsv(`monthly-report-${selectedMonth}.csv`, summary);
      }
    }
  }

  /*──────────────────────────────────────────*/
  //  Pre-computed stat card arrays (to avoid JSX parsing issues)
  /*──────────────────────────────────────────────────────────────*/

  const dailyStatCards: StatCardRow[] = [
    { label: "Total Staff", value: dailyReport.totalStaff, icon: Users, color: "var(--company)" },
    { label: "Present", value: dailyReport.present, icon: CheckCircle2, color: "var(--law)" },
    { label: "Late", value: dailyReport.late, icon: Clock3, color: "var(--warning)" },
    { label: "Absent", value: dailyReport.absent, icon: AlertTriangle, color: "var(--danger, #c81e1e)" },
    { label: "On Leave", value: dailyReport.permission, icon: FileText, color: "#1e40af" },
    { label: "Attendance Rate", value: `${dailyReport.attendanceRate}%`, icon: TrendingUp, color: "#2563eb" },
  ];

  const weeklyStatCards: StatCardRow[] = [
    { label: "Week Start", value: weeklyReport.weekStart, icon: CalendarDays, color: "var(--company)" },
    { label: "Total Present", value: weeklyReport.totalPresent, icon: CheckCircle2, color: "var(--law)" },
    { label: "Total Late", value: weeklyReport.totalLate, icon: Clock3, color: "var(--warning)" },
    { label: "Total Absent", value: weeklyReport.totalAbsent, icon: AlertTriangle, color: "var(--danger, #c81e1e)" },
    { label: "Total On Leave", value: weeklyReport.totalPermission, icon: FileText, color: "#1e40af" },
  ];

  const monthlyStatCards: StatCardRow[] = [
    { label: "Total Working Days", value: monthlyReport.totals.totalWorkingDays, icon: CalendarDays, color: "var(--company)" },
    { label: "Total Present Days", value: monthlyReport.totals.totalPresentDays, icon: CheckCircle2, color: "var(--law)" },
    { label: "Total Absent Days", value: monthlyReport.totals.totalAbsentDays, icon: AlertTriangle, color: "var(--danger, #c81e1e)" },
    { label: "Total Late Days", value: monthlyReport.totals.totalLateDays, icon: Clock3, color: "var(--warning)" },
    { label: "Total Working Hours", value: monthlyReport.totals.totalWorkingHours.toFixed(2), icon: Clock3, color: "#2563eb" },
    { label: "Approved Leave Days", value: monthlyReport.totals.totalApprovedLeaveDays, icon: FileText, color: "#1e40af" },
    { label: "Avg. Attendance Rate", value: `${monthlyReport.totals.averageAttendanceRate}%`, icon: TrendingUp, color: "#059669" },
  ];

  const tabItems = [
    { key: "daily" as ReportType, label: "Daily Report", icon: CalendarDays },
    { key: "weekly" as ReportType, label: "Weekly Report", icon: TrendingUp },
    { key: "monthly" as ReportType, label: "Monthly Report", icon: CheckCircle2 },
  ];

  /*──────────────────────────────────────────*/
  //  Render
  /*──────────────────────────────────────────────────────────────*/

  return (
    <section className="report-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Reports</p>
          <h1 className="page-title">Attendance Reports</h1>
          <p className="page-subtitle">Daily, weekly, and monthly attendance summaries with export options.</p>
        </div>
      </header>

      {/* Report Type Selector */}
      <div className="card report-type-card">
        <div className="report-type-tabs">
          {tabItems.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              className={`report-tab ${reportType === key ? "is-active" : ""}`}
              onClick={() => setReportType(key)}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Filters */}
      <div className="card report-filter-card">
        <div className="report-filter-title">
          <Filter size={17} />
          <span>Report filters</span>
        </div>
        <div className="report-filter-grid">
          {(reportType === "daily" || reportType === "weekly") && (
            <div className="field">
              <label htmlFor="date-filter">Date</label>
              <input
                id="date-filter"
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
              />
            </div>
          )}
          {reportType === "monthly" && (
            <div className="field">
              <label htmlFor="month-filter">Month</label>
              <select id="month-filter" value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)}>
                {monthOptions.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor="dept-filter">Department</label>
            <select
              id="dept-filter"
              value={departmentFilter || "all"}
              onChange={(e) => setDepartmentFilter(e.target.value === "all" ? null : e.target.value)}
            >
              <option value="all">All Departments</option>
              {departments.map((dept) => (
                <option key={dept} value={dept}>{dept}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="search-filter">Search Employee</label>
            <input
              id="search-filter"
              type="text"
              placeholder="Search by name…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="report-export-menu">
            <button type="button" className="btn secondary report-export-btn" onClick={() => setExportModalOpen(true)}>
              <Download size={16} /> Export <ChevronDown size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* ── Daily Report ───────────────────────────────────────── */}
      {reportType === "daily" && (
        <div className="daily-report-section">
          <div className="stats-grid" style={{ marginBottom: "0.8rem" }}>
            {dailyStatCards.map(({ label, value, icon: Icon, color }) => (
              <article className="stat-card" key={label}>
                <Icon size={18} color={color} />
                <div className="stat-value" style={{ color }}>{value}</div>
                <p className="stat-label">{label}</p>
              </article>
            ))}
          </div>

          <div className="card">
            <div className="compact-note" style={{ marginBottom: "0.7rem" }}>
              <h2 className="section-title">Daily Attendance — {formatLongDate(selectedDate)}</h2>
            </div>
            <div className="table-wrap report-desktop-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Department</th>
                    <th>Check-In</th>
                    <th>Lunch Out</th>
                    <th>Afternoon In</th>
                    <th>Check-Out</th>
                    <th>Working Hours</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyReport.staffRows
                    .filter(({ staff }) => {
                      if (departmentFilter && staff.department !== departmentFilter) return false;
                      if (searchQuery && !staff.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
                      if (filterStatus) {
                        const row = dailyReport.staffRows.find((r) => r.staff.id === staff.id);
                        const statusKey = (row ? STATUS_META[row.finalStatus]?.label : "").toLowerCase();
                        if (filterStatus === "present") return statusKey === "present";
                        if (filterStatus === "late") return statusKey === "late";
                        if (filterStatus === "absent") return statusKey === "absent";
                        if (filterStatus === "permission") return statusKey === "on leave";
                        return false;
                      }
                      return true;
                    })
                    .map(({ staff, record, finalStatus, noteText, workingHours }) => {
                      const statusMeta = STATUS_META[finalStatus] || { label: finalStatus, color: "#64748b", bg: "#f1f5f9" };
                      return (
                        <tr key={staff.id}>
                          <td>
                            <div className="staff-line">
                              {staff.photoUrl ? (
                                <Image
                                  className="avatar-photo"
                                  src={staff.photoUrl}
                                  alt={staff.name}
                                  width={32}
                                  height={32}
                                />
                              ) : (
                                <span className="avatar">{getStaffInitials(staff.name)}</span>
                              )}
                              <div>
                                <p className="item-title">{staff.name}</p>
                                <p className="muted" style={{ fontSize: "0.75rem" }}>{staff.department}</p>
                              </div>
                            </div>
                          </td>
                          <td>{staff.department}</td>
                          <td>{formatTime(record?.morningIn || record?.checkIn)}</td>
                          <td>{formatTime(record?.lunchOut)}</td>
                          <td>{formatTime(record?.afternoonIn)}</td>
                          <td>{formatTime(record?.endOut || record?.checkOut)}</td>
                          <td>
                            {workingHours && workingHours.isComplete ? (
                              <span>{formatWorkingHours(workingHours.totalMinutes)}</span>
                            ) : (
                              <span>—</span>
                            )}
                          </td>
                          <td>
                            <span className={`pill ${statusClass(finalStatus)}`}>
                              {statusMeta.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            <div className="report-summary">
              <p><strong>Summary:</strong> {dailyReport.present} Present · {dailyReport.late} Late · {dailyReport.absent} Absent · {dailyReport.permission} On Leave</p>
              <p><strong>Total Working Hours:</strong> {dailyReport.totalWorkingHours.toFixed(2)} hours</p>
              <p><strong>Attendance Rate:</strong> {dailyReport.attendanceRate}%</p>
            </div>
          </div>
        </div>
      )}

      {/* ── Weekly Report ───────────────────────────────────────── */}
      {reportType === "weekly" && (
        <div className="weekly-report-section">
          <div className="stats-grid" style={{ marginBottom: "0.8rem" }}>
            {weeklyStatCards.map(({ label, value, icon: Icon, color }) => (
              <article className="stat-card" key={label}>
                <Icon size={18} color={color} />
                <div className="stat-value" style={{ color }}>{value}</div>
                <p className="stat-label">{label}</p>
              </article>
            ))}
          </div>

          <div className="card">
            <div className="compact-note" style={{ marginBottom: "0.7rem" }}>
              <h2 className="section-title">Weekly Attendance — {weeklyReport.weekStart} to {weeklyReport.weekEnd}</h2>
            </div>
            <div className="table-wrap report-desktop-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Day</th>
                    <th>Present</th>
                    <th>Late</th>
                    <th>Absent</th>
                    <th>On Leave</th>
                    <th>Total Staff</th>
                  </tr>
                </thead>
                <tbody>
                  {weeklyReport.days.map((day) => (
                    <tr key={day.date}>
                      <td>{day.fullLabel}{day.isWeekend ? " (Weekend)" : ""}</td>
                      <td>{day.label}</td>
                      <td><span className="pill present">{day.present}</span></td>
                      <td><span className="pill late">{day.late}</span></td>
                      <td><span className="pill absent">{day.absent}</span></td>
                      <td><span className="pill" style={{ background: "var(--soft-blue)", color: "#1e40af" }}>{day.permission}</span></td>
                      <td>{day.totalStaff}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── Monthly Report ───────────────────────────────────────── */}
      {reportType === "monthly" && (
        <div className="monthly-report-section">
          <div className="stats-grid" style={{ marginBottom: "0.8rem" }}>
            {monthlyStatCards.map(({ label, value, icon: Icon, color }) => (
              <article className="stat-card" key={label}>
                <Icon size={18} color={color} />
                <div className="stat-value" style={{ color }}>{value}</div>
                <p className="stat-label">{label}</p>
              </article>
            ))}
          </div>

          <div className="card">
            <div className="compact-note" style={{ marginBottom: "0.7rem" }}>
              <h2 className="section-title">Monthly Attendance — {monthlyReport.monthLabel}</h2>
            </div>
            <div className="table-wrap report-desktop-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Department</th>
                    <th>Present Days</th>
                    <th>Absent Days</th>
                    <th>Late Days</th>
                    <th>Leave Days</th>
                    <th>Working Hours</th>
                    <th>Attendance Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyReport.staffStats
                    .filter(({ staff }) => {
                      if (departmentFilter && staff.department !== departmentFilter) return false;
                      if (searchQuery && !staff.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
                      return true;
                    })
                    .map(({ staff, presentDays, absentDays, lateDays, permissionDays, totalWorkingHours, attendanceRate }) => (
                      <tr key={staff.id}>
                        <td>
                          <div className="staff-line">
                            {staff.photoUrl ? (
                              <Image
                                className="avatar-photo"
                                src={staff.photoUrl}
                                alt={staff.name}
                                width={32}
                                height={32}
                              />
                            ) : (
                              <span className="avatar">{getStaffInitials(staff.name)}</span>
                            )}
                            <div>
                              <p className="item-title">{staff.name}</p>
                              <p className="muted" style={{ fontSize: "0.75rem" }}>{staff.department}</p>
                            </div>
                          </div>
                        </td>
                        <td>{staff.department}</td>
                        <td>{presentDays}</td>
                        <td>{absentDays}</td>
                        <td>{lateDays}</td>
                        <td>{permissionDays}</td>
                        <td>{totalWorkingHours.toFixed(2)}</td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                            <div style={{ flex: 1, height: "6px", background: "var(--border)", borderRadius: "3px", minWidth: "60px" }}>
                              <div style={{ width: `${attendanceRate}%`, height: "100%", background: attendanceRate >= 80 ? "var(--law)" : attendanceRate >= 60 ? "var(--warning)" : "var(--academy)", borderRadius: "3px" }} />
                            </div>
                            <span style={{ fontSize: "0.82rem", fontWeight: 600 }}>{attendanceRate}%</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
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

      {exportModalOpen && (
        <div className="report-export-modal" role="dialog" aria-modal="true" aria-label="Export attendance report">
          <button type="button" className="report-export-backdrop" aria-label="Close export dialog" onClick={() => setExportModalOpen(false)} />
          <div className="report-export-dialog">
            <div className="report-export-head">
              <span className="report-export-head-icon" aria-hidden="true"><Download size={20} /></span>
              <div className="report-export-head-copy">
                <h2 className="report-export-title">Export {reportTypeLabel} Report</h2>
                <p className="muted report-export-range">{reportRangeLabel}</p>
              </div>
              <button type="button" className="report-export-close" onClick={() => setExportModalOpen(false)} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className="report-export-field">
              <span className="report-export-label">File format</span>
              <div className="report-export-formats" role="group" aria-label="File format">
                {([
                  { key: "excel" as const, label: "Excel", hint: ".xlsx", icon: FileSpreadsheet },
                  { key: "csv" as const, label: "CSV", hint: ".csv", icon: FileText },
                  { key: "pdf" as const, label: "PDF", hint: ".pdf", icon: FileText },
                ]).map(({ key, label, hint, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    className={`report-export-format${exportFormat === key ? " active" : ""}`}
                    onClick={() => setExportFormat(key)}
                  >
                    <Icon size={18} />
                    <span className="report-export-format-label">{label}</span>
                    <span className="report-export-format-hint">{hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="report-export-preview">
              <div className="report-export-preview-item">
                <span className="report-export-preview-value">{reportTypeLabel}</span>
                <span className="report-export-preview-label">Report</span>
              </div>
              <div className="report-export-preview-item">
                <span className="report-export-preview-value">
                  {exportFormat === "excel" ? "XLS" : exportFormat.toUpperCase()}
                </span>
                <span className="report-export-preview-label">Format</span>
              </div>
            </div>

            <div className="report-export-actions">
              <button type="button" className="btn secondary" onClick={() => setExportModalOpen(false)}>Cancel</button>
              <button type="button" className="btn primary" onClick={() => handleExport(exportFormat)}>
                <Download size={16} />
                Download {exportFormat === "excel" ? "Excel" : exportFormat.toUpperCase()}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
