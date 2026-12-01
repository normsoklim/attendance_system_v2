// src/server/modules/reports/reportFiles.ts
// Server-side validation & sanitisation for uploaded intern report documents.
// Checks extension, size AND magic bytes so renamed executables or HTML files
// cannot be uploaded as documents.

import {
  REPORT_FILE_RULES,
  getFileExtension,
  isAllowedReportExtension,
} from "@/shared/report-backup";
import { ReportValidationError } from "./internReportData";

export type ValidatedUploadFile = {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  data: Buffer;
};

const CANONICAL_MIME: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function hasPrefix(buf: Buffer, bytes: number[]): boolean {
  if (buf.length < bytes.length) return false;
  return bytes.every((b, idx) => buf[idx] === b);
}

function matchesMagicBytes(ext: string, buf: Buffer): boolean {
  if (ext === "pdf") {
    // Allow optional UTF-8 BOM or leading whitespace before %PDF-
    const head = buf.subarray(0, 16).toString("latin1");
    return head.includes("%PDF-");
  }
  if (ext === "docx" || ext === "pptx" || ext === "xlsx") {
    // Office Open XML files are ZIP archives (PK\x03\x04 or empty PK\x05\x06)
    return hasPrefix(buf, [0x50, 0x4b, 0x03, 0x04]) || hasPrefix(buf, [0x50, 0x4b, 0x05, 0x06]);
  }
  if (ext === "doc" || ext === "ppt" || ext === "xls") {
    // Legacy Office binary OLE compound files (or occasionally XML/RTF for .doc)
    return hasPrefix(buf, OLE_MAGIC) || buf.subarray(0, 5).toString("latin1") === "{\\rtf";
  }
  return false;
}

export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || "document";
  const cleaned = base
    .replace(/[\u0000-\u001F\u007F<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "document";
  if (cleaned.length <= 140) return cleaned;
  const ext = getFileExtension(cleaned);
  const stem = ext ? cleaned.slice(0, -(ext.length + 1)) : cleaned;
  return ext ? `${stem.slice(0, 130)}.${ext}` : cleaned.slice(0, 140);
}

export function deriveReportTitle(fileNames: string[], reportDate: string): string {
  const first = fileNames[0];
  if (!first) return `Daily Report (${reportDate})`;
  const dot = first.lastIndexOf(".");
  const stem = (dot > 0 ? first.slice(0, dot) : first).replace(/[_-]+/g, " ").trim();
  const base = stem.length >= 2 ? stem : first;
  if (fileNames.length <= 1) return base.slice(0, 120);
  const suffix = ` (+${fileNames.length - 1})`;
  return `${base.slice(0, 120 - suffix.length)}${suffix}`;
}

export async function validateUploadedFiles(files: File[]): Promise<ValidatedUploadFile[]> {
  if (files.length > REPORT_FILE_RULES.maxFiles) {
    throw new ReportValidationError(
      `You can upload up to ${REPORT_FILE_RULES.maxFiles} files per report.`,
    );
  }

  const results: ValidatedUploadFile[] = [];

  for (const file of files) {
    const fileName = sanitizeFileName(file.name || "");
    const ext = getFileExtension(fileName);

    if (!isAllowedReportExtension(ext)) {
      throw new ReportValidationError(
        `"${fileName}" is not supported. Please upload PDF, Word, PowerPoint or Excel files.`,
      );
    }

    if (file.size <= 0) {
      throw new ReportValidationError(`"${fileName}" is empty.`);
    }

    if (file.size > REPORT_FILE_RULES.maxBytes) {
      throw new ReportValidationError(
        `"${fileName}" is larger than 4 MB. Please upload a smaller file.`,
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!matchesMagicBytes(ext, buffer)) {
      throw new ReportValidationError(
        `"${fileName}" does not look like a valid ${ext.toUpperCase()} document.`,
      );
    }

    results.push({
      fileName,
      mimeType: CANONICAL_MIME[ext] ?? "application/octet-stream",
      sizeBytes: buffer.byteLength,
      data: buffer,
    });
  }

  return results;
}
