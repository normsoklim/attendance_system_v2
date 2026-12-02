// src/features/activities/components/activityPage.tsx

"use client";

import { Activity, CalendarClock, ChevronRight, FileText, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import type {
  AttendanceCorrectionRequest,
  AttendanceRecord,
  AttendanceSnapshot,
  PermissionRequest,
} from "@/shared/types";
import { LEAVE_TYPE_LABELS } from "@/shared/types";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import { formatDateDisplay } from "@/lib/format/dates";
import { isSafeHttpUrl } from "@/shared/security/safe-url";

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

/** Format an ISO timestamp into a friendly local date-time string. */
function formatDateTime(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatDateDisplay(value);
  return date.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type ActivityKind = "Attendance" | "Permission" | "Correction";
type ActivityFilter = "all" | ActivityKind;

type ActivityItem = {
  id: string;
  kind: ActivityKind;
  label: ActivityKind;
  title: string;
  detail: string;
  time: string;
  status: string;
  staffName: string;
  raw: PermissionRequest | AttendanceCorrectionRequest | AttendanceRecord;
};

export default function ActivityPage({ snapshot }: { snapshot: AttendanceSnapshot }) {
  const { t } = useLanguage();
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ActivityItem | null>(null);

  function toggleFilter(kind: ActivityKind) {
    setFilter((prev) => (prev === kind ? "all" : kind));
  }

  const recentActivity = useMemo<ActivityItem[]>(() => {
    const items: ActivityItem[] = [
      ...snapshot.permissions.map((permission) => {
        const staff = snapshot.staff.find((item) => item.id === permission.staffId);
        const staffName = staff?.name || t("activity.unknown");
        return {
          id: `permission-${permission.id}`,
          kind: "Permission" as const,
          label: "Permission" as const,
          title: `${staffName} - ${leaveTypeLabel(permission.leaveType, t)}`,
          detail: `${statusLabel(permission.status, t)} for ${formatDateDisplay(permission.fromDate)}${permission.toDate ? ` to ${formatDateDisplay(permission.toDate)}` : ""}`,
          time: permission.reviewedAt || permission.createdAt || permission.fromDate,
          status: permission.status,
          staffName,
          raw: permission,
        };
      }),
      ...(snapshot.corrections || []).map((correction) => {
        const staff = snapshot.staff.find((item) => item.id === correction.staffId);
        const staffName = staff?.name || t("activity.unknown");
        return {
          id: `correction-${correction.id}`,
          kind: "Correction" as const,
          label: "Correction" as const,
          title: `${staffName} - ${formatDateDisplay(correction.date)}`,
          detail: `${statusLabel(correction.status, t)}${correction.managerComment ? ` - ${correction.managerComment}` : ""}`,
          time: correction.reviewedAt || correction.createdAt || correction.date,
          status: correction.status,
          staffName,
          raw: correction,
        };
      }),
      ...snapshot.records.map((record) => {
        const staff = snapshot.staff.find((item) => item.id === record.staffId);
        const staffName = staff?.name || t("activity.unknown");
        return {
          id: `attendance-${record.id}`,
          kind: "Attendance" as const,
          label: "Attendance" as const,
          title: staffName,
          detail: `${statusLabel(record.status, t)} on ${formatDateDisplay(record.date)}${record.note ? ` - ${record.note}` : ""}`,
          time: record.date,
          status: record.status,
          staffName,
          raw: record,
        };
      }),
    ];
    return items
      .sort((a, b) => String(b.time).localeCompare(String(a.time)))
      .slice(0, 40);
  }, [snapshot, t]);

  const totals = {
    attendance: recentActivity.filter((item) => item.label === "Attendance").length,
    permission: recentActivity.filter((item) => item.label === "Permission").length,
    correction: recentActivity.filter((item) => item.label === "Correction").length,
  };

  const visibleActivity = useMemo(() => {
    const byKind =
      filter === "all" ? recentActivity : recentActivity.filter((item) => item.label === filter);
    const q = query.trim().toLowerCase();
    if (!q) return byKind;
    return byKind.filter((item) =>
      [item.title, item.detail, item.staffName, statusLabel(item.status, t), t(LABEL_KEYS[item.label])]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [recentActivity, filter, query, t]);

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
        <div className="dept-search activity-search" style={{ marginBottom: "0.8rem" }}>
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("activity.searchPlaceholder")}
            aria-label={t("activity.searchPlaceholder")}
          />
          {query && (
            <button
              type="button"
              className="dept-search-clear"
              onClick={() => setQuery("")}
              aria-label={t("activity.searchClear")}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <div className="dashboard-activity-list">
          {visibleActivity.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              {query.trim() ? t("activity.noMatch") : t("activity.noRecent")}
            </p>
          ) : visibleActivity.map((item) => (
            <button
              type="button"
              className="dashboard-activity-item dashboard-activity-item--clickable"
              key={item.id}
              onClick={() => setSelected(item)}
              aria-label={`${item.title} — ${t("activity.viewDetail")}`}
            >
              <span className={`pill ${item.status}`}>{t(LABEL_KEYS[item.label])}</span>
              <div className="dashboard-activity-item-copy">
                <p className="item-title">{item.title}</p>
                <p className="muted">{item.detail}</p>
              </div>
              <span className="muted activity-time">{formatDateDisplay(item.time)}</span>
              <ChevronRight size={18} className="activity-item-chevron" />
            </button>
          ))}
        </div>
      </div>

      {selected && (
        <ActivityDetailModal item={selected} onClose={() => setSelected(null)} />
      )}
    </section>
  );
}

function ActivityDetailModal({ item, onClose }: { item: ActivityItem; onClose: () => void }) {
  const { t } = useLanguage();

  return (
    <div
      className="dept-modal"
      role="dialog"
      aria-modal="true"
      aria-label={t("activity.detailTitle")}
    >
      <button className="dept-modal-backdrop" type="button" onClick={onClose} aria-label={t("activity.close")} />
      <div className="dept-dialog">
        <div className="dept-dialog-header">
          <div className="dept-dialog-icon">
            {item.kind === "Attendance" ? <Activity size={20} /> : <CalendarClock size={20} />}
          </div>
          <div className="dept-dialog-header-text">
            <h2 className="dept-dialog-title">{t("activity.detailTitle")}</h2>
            <p className="dept-dialog-sub">{t(LABEL_KEYS[item.label])}</p>
          </div>
          <button type="button" className="dept-dialog-close" onClick={onClose} aria-label={t("activity.close")}>
            <X size={18} />
          </button>
        </div>

        <div className="dept-dialog-body">
          <ActivityDetailBody item={item} />
        </div>

        <div className="dept-dialog-footer">
          <button type="button" className="dept-btn dept-btn--primary" onClick={onClose}>
            {t("activity.close")}
          </button>
        </div>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: TranslationKey; value: string }) {
  const { t } = useLanguage();
  if (!value) return null;
  return (
    <div className="activity-detail-row">
      <span className="activity-detail-label">{t(label)}</span>
      <span className="activity-detail-value">{value}</span>
    </div>
  );
}

function ActivityDetailBody({ item }: { item: ActivityItem }) {
  const { t } = useLanguage();

  if (item.kind === "Permission") {
    const permission = item.raw as PermissionRequest;
    return (
      <div className="activity-detail-grid">
        <DetailRow label="activity.staff" value={item.staffName} />
        <DetailRow label="activity.type" value={t(LABEL_KEYS.Permission)} />
        <DetailRow label="activity.leaveType" value={leaveTypeLabel(permission.leaveType, t)} />
        <DetailRow label="activity.status" value={statusLabel(permission.status, t)} />
        <DetailRow label="activity.fromDate" value={formatDateDisplay(permission.fromDate)} />
        <DetailRow label="activity.toDate" value={permission.toDate ? formatDateDisplay(permission.toDate) : ""} />
        <DetailRow label="activity.returnDate" value={permission.returnDate ? formatDateDisplay(permission.returnDate) : ""} />
        <DetailRow label="activity.days" value={permission.days != null ? String(permission.days) : ""} />
        <DetailRow label="activity.reason" value={permission.reason} />
        <DetailRow label="activity.managerComment" value={permission.managerComment || ""} />
        <DetailRow label="activity.createdAt" value={formatDateTime(permission.createdAt)} />
        <DetailRow label="activity.reviewedBy" value={permission.reviewedBy || ""} />
        <DetailRow label="activity.reviewedAt" value={formatDateTime(permission.reviewedAt)} />
        {isSafeHttpUrl(permission.documentUrl) && (
          <div className="activity-detail-row activity-detail-row--wide">
            <span className="activity-detail-label">{t("activity.document")}</span>
            <a
              className="activity-detail-link"
              href={permission.documentUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <FileText size={15} />
              {t("activity.document")}
            </a>
          </div>
        )}
      </div>
    );
  }

  if (item.kind === "Correction") {
    const correction = item.raw as AttendanceCorrectionRequest;
    return (
      <div className="activity-detail-grid">
        <DetailRow label="activity.staff" value={item.staffName} />
        <DetailRow label="activity.type" value={t(LABEL_KEYS.Correction)} />
        <DetailRow label="activity.date" value={formatDateDisplay(correction.date)} />
        <DetailRow label="activity.status" value={statusLabel(correction.status, t)} />
        <DetailRow label="activity.morningIn" value={correction.requestedCheckIn || ""} />
        <DetailRow label="activity.lunchOut" value={correction.requestedLunchOut || ""} />
        <DetailRow label="activity.afternoonIn" value={correction.requestedAfternoonIn || ""} />
        <DetailRow label="activity.checkOut" value={correction.requestedCheckOut || ""} />
        <DetailRow label="activity.returnTime" value={correction.returnTime || ""} />
        <DetailRow label="activity.reason" value={correction.reason} />
        <DetailRow label="activity.managerComment" value={correction.managerComment || ""} />
        <DetailRow label="activity.createdAt" value={formatDateTime(correction.createdAt)} />
        <DetailRow label="activity.reviewedBy" value={correction.reviewedBy || ""} />
        <DetailRow label="activity.reviewedAt" value={formatDateTime(correction.reviewedAt)} />
      </div>
    );
  }

  const record = item.raw as AttendanceRecord;
  return (
    <div className="activity-detail-grid">
      <DetailRow label="activity.staff" value={item.staffName} />
      <DetailRow label="activity.type" value={t(LABEL_KEYS.Attendance)} />
      <DetailRow label="activity.date" value={formatDateDisplay(record.date)} />
      <DetailRow label="activity.status" value={statusLabel(record.status, t)} />
      <DetailRow label="activity.morningIn" value={record.morningIn || record.checkIn || ""} />
      <DetailRow label="activity.lunchOut" value={record.lunchOut || ""} />
      <DetailRow label="activity.afternoonIn" value={record.afternoonIn || ""} />
      <DetailRow label="activity.checkOut" value={record.endOut || record.checkOut || ""} />
      <DetailRow label="activity.note" value={record.note} />
    </div>
  );
}
