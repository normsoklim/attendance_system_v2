// src/features/activities/components/activityPage.tsx

"use client";

import { Activity, CalendarClock } from "lucide-react";
import { useMemo, useState } from "react";
import type { AttendanceSnapshot } from "@/shared/types";
import { LEAVE_TYPE_LABELS } from "@/shared/types";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import { formatDateDisplay } from "@/lib/format/dates";

function leaveTypeLabel(lt?: string, t?: (key: TranslationKey) => string): string {
  if (!lt) return "";
  const map: Record<string, TranslationKey> = {
    annual: "perm.leaveAnnual",
    sick: "perm.leaveSick",
    maternity: "perm.leaveMaternity",
    unpaid: "perm.leaveUnpaid",
    special: "perm.leaveSpecial",
  };
  const key = map[lt];
  if (key && t) return t(key);
  return LEAVE_TYPE_LABELS[lt as keyof typeof LEAVE_TYPE_LABELS] || lt;
}

const LABEL_KEYS: Record<string, TranslationKey> = {
  Attendance: "activity.attendance",
  Permission: "activity.permission",
  Correction: "activity.correction",
};

const STATUS_KEYS: Record<string, TranslationKey> = {
  approved: "activity.statusApproved",
  pending: "activity.statusPending",
  rejected: "activity.statusRejected",
  present: "activity.statusPresent",
  late: "activity.statusLate",
  absent: "activity.statusAbsent",
};

function statusLabel(status: string, t: (key: TranslationKey) => string): string {
  const key = STATUS_KEYS[status];
  return key ? t(key) : status;
}

type ActivityKind = "Attendance" | "Permission" | "Correction";
type ActivityFilter = "all" | ActivityKind;

export default function ActivityPage({ snapshot }: { snapshot: AttendanceSnapshot }) {
  const { t } = useLanguage();
  const [filter, setFilter] = useState<ActivityFilter>("all");

  function toggleFilter(kind: ActivityKind) {
    setFilter((prev) => (prev === kind ? "all" : kind));
  }

  const recentActivity = [
    ...snapshot.permissions.map((permission) => {
      const staff = snapshot.staff.find((item) => item.id === permission.staffId);
      return {
        id: `permission-${permission.id}`,
        label: "Permission",
        title: `${staff?.name || t("activity.unknown")} - ${leaveTypeLabel(permission.leaveType, t)}`,
        detail: `${statusLabel(permission.status, t)} for ${formatDateDisplay(permission.fromDate)}${permission.toDate ? ` to ${formatDateDisplay(permission.toDate)}` : ""}`,
        time: permission.reviewedAt || permission.createdAt || permission.fromDate,
        status: permission.status,
      };
    }),
    ...(snapshot.corrections || []).map((correction) => {
      const staff = snapshot.staff.find((item) => item.id === correction.staffId);
      return {
        id: `correction-${correction.id}`,
        label: "Correction",
        title: `${staff?.name || t("activity.unknown")} - ${formatDateDisplay(correction.date)}`,
        detail: `${statusLabel(correction.status, t)}${correction.managerComment ? ` - ${correction.managerComment}` : ""}`,
        time: correction.reviewedAt || correction.createdAt || correction.date,
        status: correction.status,
      };
    }),
    ...snapshot.records.map((record) => {
      const staff = snapshot.staff.find((item) => item.id === record.staffId);
      return {
        id: `attendance-${record.id}`,
        label: "Attendance",
        title: staff?.name || t("activity.unknown"),
        detail: `${statusLabel(record.status, t)} on ${formatDateDisplay(record.date)}${record.note ? ` - ${record.note}` : ""}`,
        time: record.date,
        status: record.status,
      };
    }),
  ].sort((a, b) => String(b.time).localeCompare(String(a.time))).slice(0, 40);

  const totals = {
    attendance: recentActivity.filter((item) => item.label === "Attendance").length,
    permission: recentActivity.filter((item) => item.label === "Permission").length,
    correction: recentActivity.filter((item) => item.label === "Correction").length,
  };

  const visibleActivity = useMemo(
    () => (filter === "all" ? recentActivity : recentActivity.filter((item) => item.label === filter)),
    [recentActivity, filter],
  );

  return (
    <section>
      <header className="page-header">
        <div>
          <p className="eyebrow">{t("activity.eyebrow")}</p>
          <h1 className="page-title">{t("activity.title")}</h1>
          <p className="page-subtitle">{t("activity.subtitle")}</p>
        </div>
        <div className="metric-chip">
          <span className="metric-value">{recentActivity.length}</span>
          <p className="muted">{t("activity.latestEvents")}</p>
        </div>
      </header>

      <div className="stats-grid">
        <button
          type="button"
          className={`stat-card${filter === "Attendance" ? " is-active" : ""}`}
          onClick={() => toggleFilter("Attendance")}
          aria-pressed={filter === "Attendance"}
        >
          <Activity size={18} color="var(--company)" />
          <div className="stat-value">{totals.attendance}</div>
          <p className="stat-label">{t("activity.attendance")}</p>
        </button>
        <button
          type="button"
          className={`stat-card${filter === "Permission" ? " is-active" : ""}`}
          onClick={() => toggleFilter("Permission")}
          aria-pressed={filter === "Permission"}
        >
          <CalendarClock size={18} color="#d97706" />
          <div className="stat-value" style={{ color: "#d97706" }}>{totals.permission}</div>
          <p className="stat-label">{t("activity.permission")}</p>
        </button>
        <button
          type="button"
          className={`stat-card${filter === "Correction" ? " is-active" : ""}`}
          onClick={() => toggleFilter("Correction")}
          aria-pressed={filter === "Correction"}
        >
          <CalendarClock size={18} color="#7c3aed" />
          <div className="stat-value" style={{ color: "#7c3aed" }}>{totals.correction}</div>
          <p className="stat-label">{t("activity.correction")}</p>
        </button>
      </div>

      <div className="card dashboard-activity-card">
        <div className="compact-note" style={{ marginBottom: "0.8rem" }}>
          <h2 className="section-title">{t("activity.allEvents")}</h2>
          <p className="muted">{t("activity.showing")}</p>
        </div>
        <div className="dashboard-activity-list">
          {visibleActivity.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>{t("activity.noRecent")}</p>
          ) : visibleActivity.map((item) => (
            <div className="dashboard-activity-item" key={item.id}>
              <span className={`pill ${item.status}`}>{t(LABEL_KEYS[item.label])}</span>
              <div>
                <p className="item-title">{item.title}</p>
                <p className="muted">{item.detail}</p>
              </div>
              <span className="muted activity-time">{formatDateDisplay(item.time)}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
