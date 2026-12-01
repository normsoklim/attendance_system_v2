// src/features/report-backup/components/report-card.tsx

"use client";

import type { ReactNode } from "react";
import { Download } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";
import { getFileExtension, type InternReportDto } from "@/shared/report-backup";
import { reportFileDownloadUrl } from "../api/report-backup.client";
import { CATEGORY_LABEL_KEYS, STATUS_LABEL_KEYS } from "../utils/labels";
import { formatDateTime, initialsOf } from "../utils/dates";
import { formatBytes } from "../utils/save-to-device";
import { DocumentToolLogo } from "./document-logos";

export default function ReportCard({
  report,
  showIntern = false,
  children,
}: {
  report: InternReportDto;
  showIntern?: boolean;
  children?: ReactNode;
}) {
  const { t, language } = useLanguage();
  const locale = language === "km" ? "km" : "en-US";

  return (
    <article className="rb-report">
      <header className="rb-report-head">
        <div className="rb-report-title-wrap">
          {showIntern && (
            <span className="rb-avatar" aria-hidden="true">
              {initialsOf(report.internName)}
            </span>
          )}
          <div className="rb-report-heading">
            <h4 className="rb-report-title">{report.title}</h4>
            <p className="rb-report-meta">
              {showIntern && <strong>{report.internName}</strong>}
              {showIntern && <span aria-hidden="true"> · </span>}
              <span>{t(CATEGORY_LABEL_KEYS[report.category])}</span>
            </p>
          </div>
        </div>
        <span className={`rb-status rb-status--${report.status.toLowerCase()}`}>
          {t(STATUS_LABEL_KEYS[report.status])}
        </span>
      </header>

      {report.files.length > 0 && (
        <ul className="rb-doc-list" aria-label={t("rb.upload.attachedFiles")}>
          {report.files.map((file) => {
            const ext = getFileExtension(file.fileName).toUpperCase() || "DOC";
            return (
              <li key={file.id}>
                <a
                  className="rb-doc-item"
                  href={reportFileDownloadUrl(file.id)}
                  download={file.fileName}
                >
                  <span className={`rb-file-badge rb-file-badge--${file.kind}`} aria-hidden="true">
                    <DocumentToolLogo kind={file.kind} size={26} />
                  </span>
                  <span className="rb-doc-copy">
                    <strong className="rb-doc-name">{file.fileName}</strong>
                    <span className="rb-doc-sub">
                      {ext} · {formatBytes(file.sizeBytes)}
                    </span>
                  </span>
                  <span className="rb-doc-action" aria-hidden="true">
                    <Download size={15} />
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}

      {report.summary && <p className="rb-report-text">{report.summary}</p>}

      {report.blockers && (
        <div className="rb-report-extra">
          <strong>{t("rb.report.blockers")}</strong>
          <p>{report.blockers}</p>
        </div>
      )}
      {report.nextPlan && (
        <div className="rb-report-extra">
          <strong>{t("rb.report.nextPlan")}</strong>
          <p>{report.nextPlan}</p>
        </div>
      )}

      {report.status === "REVIEWED" && (
        <div className="rb-report-comment">
          <strong>
            {t("rb.report.reviewedBy")} {report.reviewedBy || "—"}
            {report.reviewedAt ? ` · ${formatDateTime(report.reviewedAt, locale)}` : ""}
          </strong>
          {report.adminComment && <p>{report.adminComment}</p>}
        </div>
      )}

      {children}
    </article>
  );
}
