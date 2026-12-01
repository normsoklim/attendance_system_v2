// src/features/report-backup/components/report-dropzone.tsx
// Clean, drag-and-drop document upload box for PDF, Word, Excel and PowerPoint.

"use client";

import { useId, useRef, useState } from "react";
import { UploadCloud, X } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";
import {
  REPORT_FILE_ACCEPT,
  REPORT_FILE_RULES,
  fileKindOf,
  getFileExtension,
  isAllowedReportExtension,
  type ReportFileDto,
  type ReportFileKind,
} from "@/shared/report-backup";
import { formatBytes } from "../utils/save-to-device";
import { DocumentToolLogo } from "./document-logos";

const FORMAT_CARDS: ReadonlyArray<{
  kind: ReportFileKind;
  label: string;
  ext: string;
}> = [
  { kind: "pdf", label: "PDF", ext: ".pdf" },
  { kind: "word", label: "Word", ext: ".doc / .docx" },
  { kind: "excel", label: "Excel", ext: ".xls / .xlsx" },
  { kind: "powerpoint", label: "PowerPoint", ext: ".ppt / .pptx" },
];

export default function ReportDropzone({
  existingFiles,
  pendingFiles,
  onAddFiles,
  onRemovePending,
  onRemoveExisting,
  disabled = false,
}: {
  existingFiles: ReportFileDto[];
  pendingFiles: File[];
  onAddFiles: (files: File[]) => void;
  onRemovePending: (index: number) => void;
  onRemoveExisting: (fileId: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [validationError, setValidationError] = useState("");

  const totalCount = existingFiles.length + pendingFiles.length;
  const remainingSlots = Math.max(0, REPORT_FILE_RULES.maxFiles - totalCount);

  function processIncoming(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setValidationError("");

    const accepted: File[] = [];
    const problems: string[] = [];
    const existingKeys = new Set(
      pendingFiles.map((file) => `${file.name.toLowerCase()}:${file.size}`),
    );

    for (const file of Array.from(fileList)) {
      const ext = getFileExtension(file.name);
      if (!isAllowedReportExtension(ext)) {
        problems.push(`${file.name}: ${t("rb.upload.errType")}`);
        continue;
      }
      if (file.size <= 0) {
        problems.push(`${file.name}: ${t("rb.upload.errEmpty")}`);
        continue;
      }
      if (file.size > REPORT_FILE_RULES.maxBytes) {
        problems.push(`${file.name}: ${t("rb.upload.errSize")}`);
        continue;
      }

      const key = `${file.name.toLowerCase()}:${file.size}`;
      if (existingKeys.has(key)) continue;

      if (accepted.length >= remainingSlots) {
        problems.push(t("rb.upload.errMax"));
        break;
      }

      existingKeys.add(key);
      accepted.push(file);
    }

    if (problems.length > 0) {
      setValidationError(problems[0]);
    }
    if (accepted.length > 0) {
      onAddFiles(accepted);
    }
  }

  return (
    <div className="rb-upload-field">
      <div className="rb-upload-label-row">
        <label htmlFor={inputId} className="rb-upload-label">
          {t("rb.upload.label")}
        </label>
        <span className="rb-upload-counter">
          {totalCount}/{REPORT_FILE_RULES.maxFiles} {t("rb.upload.filesCount")}
        </span>
      </div>

      <div
        className={`rb-dropzone${dragging ? " is-dragging" : ""}${disabled ? " is-disabled" : ""}`}
        onClick={() => {
          if (!disabled) inputRef.current?.click();
        }}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled && !dragging) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!disabled) processIncoming(event.dataTransfer.files);
        }}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        onKeyDown={(event) => {
          if (!disabled && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            inputRef.current?.click();
          }
        }}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          className="sr-only"
          accept={REPORT_FILE_ACCEPT}
          multiple
          disabled={disabled}
          onChange={(event) => {
            processIncoming(event.target.files);
            event.target.value = "";
          }}
        />

        <span className="rb-dropzone-icon" aria-hidden="true">
          <UploadCloud size={26} />
        </span>

        <div className="rb-dropzone-copy">
          <p className="rb-dropzone-title">
            {dragging ? t("rb.upload.dropNow") : t("rb.upload.prompt")}
          </p>
          <p className="rb-dropzone-sub">{t("rb.upload.hint")}</p>
        </div>

        <div className="rb-format-grid" aria-label={t("rb.upload.supportedLabel")}>
          {FORMAT_CARDS.map((card) => (
            <div
              key={card.kind}
              className={`rb-format-card rb-format-card--${card.kind}`}
            >
              <span className="rb-format-logo">
                <DocumentToolLogo kind={card.kind} size={46} />
              </span>
              <span className="rb-format-name">{card.label}</span>
              <span className="rb-format-ext">{card.ext}</span>
            </div>
          ))}
        </div>
      </div>

      {validationError && (
        <div className="rb-notice rb-notice--error" role="alert">
          {validationError}
        </div>
      )}

      {totalCount > 0 && (
        <ul className="rb-file-list" aria-label={t("rb.upload.selectedFiles")}>
          {existingFiles.map((file) => {
            const ext = getFileExtension(file.fileName).toUpperCase() || "DOC";
            return (
              <li className="rb-file-item" key={file.id}>
                <span className={`rb-file-badge rb-file-badge--${file.kind}`} aria-hidden="true">
                  <DocumentToolLogo kind={file.kind} size={26} />
                </span>
                <div className="rb-file-meta">
                  <p className="rb-file-name" title={file.fileName}>
                    {file.fileName}
                  </p>
                  <p className="rb-file-sub">
                    <span>{ext}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(file.sizeBytes)}</span>
                    <span className="rb-file-saved">{t("rb.upload.savedTag")}</span>
                  </p>
                </div>
                <button
                  type="button"
                  className="rb-file-remove"
                  onClick={() => onRemoveExisting(file.id)}
                  aria-label={`${t("rb.upload.remove")} ${file.fileName}`}
                  disabled={disabled}
                >
                  <X size={15} />
                </button>
              </li>
            );
          })}

          {pendingFiles.map((file, index) => {
            const kind = fileKindOf(file.name) ?? "pdf";
            const ext = getFileExtension(file.name).toUpperCase() || "DOC";
            return (
              <li className="rb-file-item" key={`${file.name}-${file.size}-${index}`}>
                <span className={`rb-file-badge rb-file-badge--${kind}`} aria-hidden="true">
                  <DocumentToolLogo kind={kind} size={26} />
                </span>
                <div className="rb-file-meta">
                  <p className="rb-file-name" title={file.name}>
                    {file.name}
                  </p>
                  <p className="rb-file-sub">
                    <span>{ext}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(file.size)}</span>
                  </p>
                </div>
                <button
                  type="button"
                  className="rb-file-remove"
                  onClick={() => onRemovePending(index)}
                  aria-label={`${t("rb.upload.remove")} ${file.name}`}
                  disabled={disabled}
                >
                  <X size={15} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
