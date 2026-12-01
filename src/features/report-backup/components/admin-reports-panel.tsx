// src/features/report-backup/components/admin-reports-panel.tsx
// Admin view: follow every intern's reports day by day and mark them reviewed.

"use client";

import { useMemo, useRef, useState } from "react";
import { CheckCircle2, ClipboardList, Users } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";
import {
  REPORT_CATEGORIES,
  REPORT_PERIOD_OPTIONS,
  REPORT_STATUSES,
  type InternReportDto,
  type ReportCategory,
  type ReportStatus,
} from "@/shared/report-backup";
import { reviewReport } from "../api/report-backup.client";
import { useReportList } from "../hooks/use-report-list";
import {
  formatDayHeading,
  formatShortDate,
  groupByDate,
  initialsOf,
  recentDays,
} from "../utils/dates";
import { CATEGORY_LABEL_KEYS, STATUS_LABEL_KEYS, describeError } from "../utils/labels";
import ActivityStrip from "./activity-strip";
import ReportCard from "./report-card";

function ReviewControls({
  report,
  onReviewed,
}: {
  report: InternReportDto;
  onReviewed: () => void;
}) {
  const { t } = useLanguage();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (report.status === "REVIEWED") return null;

  async function handleReview() {
    setBusy(true);
    setError("");
    try {
      await reviewReport(report.id, comment);
      onReviewed();
    } catch (err) {
      setError(describeError(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rb-review">
      <label className="sr-only" htmlFor={`rb-comment-${report.id}`}>
        {t("rb.admin.reviewPlaceholder")}
      </label>
      <input
        id={`rb-comment-${report.id}`}
        className="rb-review-input"
        type="text"
        maxLength={500}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        placeholder={t("rb.admin.reviewPlaceholder")}
      />
      <button className="btn" type="button" onClick={handleReview} disabled={busy}>
        <CheckCircle2 size={16} />
        {t("rb.admin.markReviewed")}
      </button>
      {error && (
        <div className="rb-notice rb-notice--error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export default function AdminReportsPanel() {
  const { t, language } = useLanguage();
  const locale = language === "km" ? "km" : "en-US";

  const [days, setDays] = useState<number>(14);
  const [internId, setInternId] = useState("");
  const [category, setCategory] = useState<ReportCategory | "">("");
  const [status, setStatus] = useState<ReportStatus | "">("");
  const listRef = useRef<HTMLElement>(null);

  const filtersActive = Boolean(internId || category || status);

  // The tracking board always shows everyone; the list below follows the filters.
  const board = useReportList({ days });
  const filtered = useReportList({ days, userId: internId || undefined, category, status }, filtersActive);

  const listSource = filtersActive ? filtered : board;
  const reports = useMemo(() => listSource.data?.reports ?? [], [listSource.data]);
  const grouped = useMemo(() => groupByDate(reports), [reports]);

  const interns = useMemo(() => board.data?.interns ?? [], [board.data]);
  const boardReports = useMemo(() => board.data?.reports ?? [], [board.data]);
  const stripDays = useMemo(() => recentDays(days), [days]);

  const reportedByIntern = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const report of boardReports) {
      const set = map.get(report.userId) ?? new Set<string>();
      set.add(report.reportDate);
      map.set(report.userId, set);
    }
    return map;
  }, [boardReports]);

  const totals = useMemo(
    () => ({
      reports: boardReports.length,
      pending: boardReports.filter((r) => r.status === "SUBMITTED").length,
      reporting: reportedByIntern.size,
    }),
    [boardReports, reportedByIntern],
  );

  function refreshAll() {
    board.reload();
    if (filtersActive) filtered.reload();
  }

  function focusIntern(userId: string) {
    setInternId(userId);
    listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function clearFilters() {
    setInternId("");
    setCategory("");
    setStatus("");
  }

  const emptyEmptyState = !board.loading && interns.length === 0;

  return (
    <div className="rb-stack">
      {/* ── Summary numbers ── */}
      <div className="rb-summary">
        <div className="rb-summary-item">
          <span className="rb-summary-value">{totals.reports}</span>
          <span className="rb-summary-label">{t("rb.admin.totalReports")}</span>
        </div>
        <div className="rb-summary-item rb-summary-item--warn">
          <span className="rb-summary-value">{totals.pending}</span>
          <span className="rb-summary-label">{t("rb.admin.pendingTotal")}</span>
        </div>
        <div className="rb-summary-item">
          <span className="rb-summary-value">{totals.reporting}</span>
          <span className="rb-summary-label">{t("rb.admin.activeInterns")}</span>
        </div>
      </div>

      {/* ── Tracking board ── */}
      <section className="att-card rb-card" aria-labelledby="rb-board-title">
        <div className="att-card-header">
          <h2 className="att-card-title" id="rb-board-title">
            <Users size={18} />
            {t("rb.admin.trackingTitle")}
          </h2>
          <div className="att-select-inline">
            <label className="sr-only" htmlFor="rb-period">
              {t("rb.admin.range")}
            </label>
            <select
              id="rb-period"
              className="rb-select"
              value={days}
              onChange={(event) => setDays(Number(event.target.value))}
            >
              {REPORT_PERIOD_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {t(
                    option === 7
                      ? "rb.period.7"
                      : option === 14
                        ? "rb.period.14"
                        : "rb.period.30",
                  )}
                </option>
              ))}
            </select>
          </div>
        </div>

        {board.error ? (
          <div className="rb-notice rb-notice--error" role="alert">
            {describeError(board.error, t)}
          </div>
        ) : board.loading && !board.data ? (
          <p className="rb-muted">{t("rb.loading")}</p>
        ) : emptyEmptyState ? (
          <div className="rb-empty">
            <p>{t("rb.admin.noInterns")}</p>
          </div>
        ) : (
          <div className="rb-board" role="table" aria-label={t("rb.admin.trackingTitle")}>
            <div className="rb-board-head" role="row">
              <span role="columnheader">{t("rb.admin.colIntern")}</span>
              <span role="columnheader">{t("rb.admin.colActivity")}</span>
              <span role="columnheader">{t("rb.admin.colReports")}</span>
              <span role="columnheader">{t("rb.admin.colLast")}</span>
              <span role="columnheader">
                <span className="sr-only">{t("rb.admin.viewIntern")}</span>
              </span>
            </div>
            {interns.map((intern) => (
              <div
                className={`rb-board-row${internId === intern.userId ? " is-selected" : ""}`}
                role="row"
                key={intern.userId}
              >
                <span className="rb-board-person" role="cell">
                  <span className="rb-avatar" aria-hidden="true">
                    {initialsOf(intern.name)}
                  </span>
                  <span className="rb-board-name">
                    {intern.name}
                    {intern.pendingCount > 0 && (
                      <span className="rb-badge-warn">
                        {intern.pendingCount} {t("rb.admin.colPending")}
                      </span>
                    )}
                  </span>
                </span>
                <span role="cell" className="rb-board-strip">
                  <ActivityStrip
                    days={stripDays}
                    reportedDates={reportedByIntern.get(intern.userId) ?? new Set<string>()}
                    label={t("rb.admin.colActivity")}
                  />
                </span>
                <span role="cell" className="rb-board-count">
                  {intern.reportCount}
                </span>
                <span role="cell" className="rb-board-last">
                  {intern.lastReportDate
                    ? formatShortDate(intern.lastReportDate, locale)
                    : t("rb.admin.noReportYet")}
                </span>
                <span role="cell">
                  <button
                    type="button"
                    className="rb-link-btn"
                    onClick={() => focusIntern(intern.userId)}
                  >
                    {t("rb.admin.viewIntern")}
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ── Reports day by day ── */}
      <section className="att-card rb-card" aria-labelledby="rb-list-title" ref={listRef}>
        <div className="att-card-header">
          <h2 className="att-card-title" id="rb-list-title">
            <ClipboardList size={18} />
            {t("rb.admin.listTitle")}
          </h2>
          {filtersActive && (
            <button type="button" className="rb-link-btn" onClick={clearFilters}>
              {t("rb.admin.clearFilters")}
            </button>
          )}
        </div>

        <div className="rb-filters">
          <div className="field">
            <label htmlFor="rb-filter-intern">{t("rb.admin.intern")}</label>
            <select
              id="rb-filter-intern"
              value={internId}
              onChange={(event) => setInternId(event.target.value)}
            >
              <option value="">{t("rb.admin.allInterns")}</option>
              {interns.map((intern) => (
                <option key={intern.userId} value={intern.userId}>
                  {intern.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="rb-filter-category">{t("rb.form.category")}</label>
            <select
              id="rb-filter-category"
              value={category}
              onChange={(event) => setCategory(event.target.value as ReportCategory | "")}
            >
              <option value="">{t("rb.cat.all")}</option>
              {REPORT_CATEGORIES.map((item) => (
                <option key={item} value={item}>
                  {t(CATEGORY_LABEL_KEYS[item])}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="rb-filter-status">{t("rb.admin.status")}</label>
            <select
              id="rb-filter-status"
              value={status}
              onChange={(event) => setStatus(event.target.value as ReportStatus | "")}
            >
              <option value="">{t("rb.status.all")}</option>
              {REPORT_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {t(STATUS_LABEL_KEYS[item])}
                </option>
              ))}
            </select>
          </div>
        </div>

        {listSource.error ? (
          <div className="rb-notice rb-notice--error" role="alert">
            {describeError(listSource.error, t)}
          </div>
        ) : listSource.loading && !listSource.data ? (
          <p className="rb-muted">{t("rb.loading")}</p>
        ) : grouped.length === 0 ? (
          <div className="rb-empty">
            <p>{t("rb.admin.empty")}</p>
          </div>
        ) : (
          <div className="rb-days">
            {grouped.map(([day, items]) => (
              <div className="rb-day" key={day}>
                <h3 className="rb-day-heading">
                  {formatDayHeading(day, locale)}
                  <span className="rb-day-count">{items.length}</span>
                </h3>
                {items.map((report) => (
                  <ReportCard report={report} showIntern key={report.id}>
                    <ReviewControls report={report} onReviewed={refreshAll} />
                  </ReportCard>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
