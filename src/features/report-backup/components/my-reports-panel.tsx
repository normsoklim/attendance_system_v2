// src/features/report-backup/components/my-reports-panel.tsx
// Intern view: upload daily report documents (PDF, Word, PowerPoint, Excel),
// edit unreviewed ones, and view your 14-day history.

"use client";

import { useMemo, useRef, useState } from "react";
import { Pencil, Send, ShieldCheck, Trash2 } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";
import { dialog } from "@/components/common/dialog-manager";
import {
  REPORT_CATEGORIES,
  REPORT_LIMITS,
  type InternReportDto,
  type ReportCategory,
  type ReportFileDto,
} from "@/shared/report-backup";
import { removeReport, saveReport } from "../api/report-backup.client";
import { useReportList } from "../hooks/use-report-list";
import { formatDayHeading, groupByDate, recentDays, todayIso } from "../utils/dates";
import { CATEGORY_LABEL_KEYS, describeError } from "../utils/labels";
import ActivityStrip from "./activity-strip";
import ReportCard from "./report-card";
import ReportDropzone from "./report-dropzone";

type FormState = {
  reportDate: string;
  category: ReportCategory;
  blockers: string;
  nextPlan: string;
};

type Notice = { type: "success" | "error"; text: string } | null;

const HISTORY_DAYS = 30;
const STRIP_DAYS = 14;

function emptyForm(): FormState {
  return {
    reportDate: todayIso(),
    category: "IT",
    blockers: "",
    nextPlan: "",
  };
}

export default function MyReportsPanel() {
  const { t, language } = useLanguage();
  const locale = language === "km" ? "km" : "en-US";

  const { data, error, loading, reload } = useReportList({ days: HISTORY_DAYS });
  const [form, setForm] = useState<FormState>(emptyForm);
  const [existingFiles, setExistingFiles] = useState<ReportFileDto[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const reports = useMemo(() => data?.reports ?? [], [data]);
  const grouped = useMemo(() => groupByDate(reports), [reports]);
  const reportedDates = useMemo(() => new Set(reports.map((r) => r.reportDate)), [reports]);
  const stripDays = useMemo(() => recentDays(STRIP_DAYS), []);
  const reportedInStrip = stripDays.filter((day) => reportedDates.has(day)).length;

  const hasDocuments = existingFiles.length + pendingFiles.length > 0;

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function startEdit(report: InternReportDto) {
    setEditingId(report.id);
    setNotice(null);
    setForm({
      reportDate: report.reportDate,
      category: report.category,
      blockers: report.blockers ?? "",
      nextPlan: report.nextPlan ?? "",
    });
    setExistingFiles(report.files);
    setPendingFiles([]);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(emptyForm());
    setExistingFiles([]);
    setPendingFiles([]);
    setNotice(null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    if (!hasDocuments) {
      setNotice({ type: "error", text: t("rb.upload.errRequired") });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      await saveReport(
        form,
        pendingFiles,
        editingId
          ? { id: editingId, keepFileIds: existingFiles.map((file) => file.id) }
          : undefined,
      );
      setNotice({ type: "success", text: t(editingId ? "rb.form.updated" : "rb.form.sent") });
      setEditingId(null);
      setForm(emptyForm());
      setExistingFiles([]);
      setPendingFiles([]);
      reload();
    } catch (err) {
      setNotice({ type: "error", text: describeError(err, t) });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(report: InternReportDto) {
    const confirmation = await dialog.show({
      icon: "warning",
      title: t("rb.report.delete"),
      text: t("rb.report.deleteConfirm"),
      showCancelButton: true,
      confirmButtonText: t("rb.report.delete"),
      cancelButtonText: t("rb.form.cancel"),
      confirmButtonColor: "var(--academy)",
    });
    if (!confirmation.isConfirmed) return;

    try {
      await removeReport(report.id);
      if (editingId === report.id) cancelEdit();
      setNotice({ type: "success", text: t("rb.report.deleted") });
      reload();
    } catch (err) {
      setNotice({ type: "error", text: describeError(err, t) });
    }
  }

  return (
    <div className="rb-grid">
      {/* ── Upload a document report ── */}
      <section className="att-card rb-card" aria-labelledby="rb-form-title">
        <div className="att-card-header">
          <h2 className="att-card-title" id="rb-form-title">
            <Send size={18} />
            {editingId ? t("rb.form.editTitle") : t("rb.form.title")}
          </h2>
        </div>

        <form className="rb-form" onSubmit={handleSubmit} ref={formRef}>
          <div className="rb-form-row">
            <div className="field">
              <label htmlFor="rb-date">{t("rb.form.date")}</label>
              <input
                id="rb-date"
                type="date"
                required
                max={todayIso()}
                value={form.reportDate}
                onChange={(e) => update("reportDate", e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="rb-category">{t("rb.form.category")}</label>
              <select
                id="rb-category"
                value={form.category}
                onChange={(e) => update("category", e.target.value as ReportCategory)}
              >
                {REPORT_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {t(CATEGORY_LABEL_KEYS[category])}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <ReportDropzone
            existingFiles={existingFiles}
            pendingFiles={pendingFiles}
            disabled={busy}
            onAddFiles={(files) => {
              setNotice(null);
              setPendingFiles((prev) => [...prev, ...files]);
            }}
            onRemovePending={(index) =>
              setPendingFiles((prev) => prev.filter((_, idx) => idx !== index))
            }
            onRemoveExisting={(fileId) =>
              setExistingFiles((prev) => prev.filter((file) => file.id !== fileId))
            }
          />

          <div className="field">
            <label htmlFor="rb-blockers">{t("rb.form.blockers")}</label>
            <textarea
              id="rb-blockers"
              rows={2}
              maxLength={REPORT_LIMITS.blockersMax}
              value={form.blockers}
              onChange={(e) => update("blockers", e.target.value)}
              placeholder={t("rb.form.blockersPlaceholder")}
            />
          </div>

          <div className="field">
            <label htmlFor="rb-next">{t("rb.form.nextPlan")}</label>
            <textarea
              id="rb-next"
              rows={2}
              maxLength={REPORT_LIMITS.nextPlanMax}
              value={form.nextPlan}
              onChange={(e) => update("nextPlan", e.target.value)}
              placeholder={t("rb.form.nextPlanPlaceholder")}
            />
          </div>

          <p className="rb-hint">
            <ShieldCheck size={14} />
            <span>{t("rb.form.privacyHint")}</span>
          </p>

          {notice && (
            <div className={`rb-notice rb-notice--${notice.type}`} role="status">
              {notice.text}
            </div>
          )}

          <div className="rb-actions">
            <button className="btn" type="submit" disabled={busy || !hasDocuments}>
              <Send size={16} />
              {busy ? t("rb.form.sending") : editingId ? t("rb.form.update") : t("rb.form.submit")}
            </button>
            {editingId && (
              <button className="btn secondary" type="button" onClick={cancelEdit} disabled={busy}>
                {t("rb.form.cancel")}
              </button>
            )}
          </div>
        </form>
      </section>

      {/* ── History ── */}
      <section className="att-card rb-card" aria-labelledby="rb-history-title">
        <div className="att-card-header">
          <h2 className="att-card-title" id="rb-history-title">
            {t("rb.my.historyTitle")}
          </h2>
          <span className="att-card-badge green">
            {reportedInStrip}/{STRIP_DAYS} {t("rb.my.daysReported")}
          </span>
        </div>

        <ActivityStrip days={stripDays} reportedDates={reportedDates} label={t("rb.my.last14")} />
        <p className="rb-strip-caption">{t("rb.my.last14")}</p>

        {error ? (
          <div className="rb-notice rb-notice--error" role="alert">
            {describeError(error, t)}
          </div>
        ) : loading && !data ? (
          <p className="rb-muted">{t("rb.loading")}</p>
        ) : grouped.length === 0 ? (
          <div className="rb-empty">
            <p>{t("rb.my.empty")}</p>
          </div>
        ) : (
          <div className="rb-days">
            {grouped.map(([day, items]) => (
              <div className="rb-day" key={day}>
                <h3 className="rb-day-heading">{formatDayHeading(day, locale)}</h3>
                {items.map((report) => (
                  <ReportCard report={report} key={report.id}>
                    {report.status === "SUBMITTED" ? (
                      <div className="rb-card-actions">
                        <button
                          type="button"
                          className="rb-link-btn"
                          onClick={() => startEdit(report)}
                        >
                          <Pencil size={14} />
                          {t("rb.report.edit")}
                        </button>
                        <button
                          type="button"
                          className="rb-link-btn rb-link-btn--danger"
                          onClick={() => handleDelete(report)}
                        >
                          <Trash2 size={14} />
                          {t("rb.report.delete")}
                        </button>
                      </div>
                    ) : (
                      <p className="rb-muted rb-locked">{t("rb.report.lockedReviewed")}</p>
                    )}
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
