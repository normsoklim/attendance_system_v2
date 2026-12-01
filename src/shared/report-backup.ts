// src/shared/report-backup.ts
// Shared rules, types and role helpers for the Report & Backup feature.
// Safe to import from both client components and server code.

/* ── Report vocabulary ─────────────────────────────────────── */

export const REPORT_CATEGORIES = ["IT", "LEGAL", "ADMIN", "OTHER"] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const REPORT_STATUSES = ["SUBMITTED", "REVIEWED"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const REPORT_LIMITS = {
  titleMax: 120,
  blockersMax: 1500,
  nextPlanMax: 1500,
  commentMax: 500,
} as const;

/* ── Report files (PDF, Word, PowerPoint, Excel) ───────────── */

export const REPORT_FILE_RULES = {
  maxFiles: 5,
  /** 4 MB per file keeps each upload inside serverless request-body limits. */
  maxBytes: 4 * 1024 * 1024,
  extensions: ["pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx"],
} as const;

/** Value for <input type="file" accept="...">. */
export const REPORT_FILE_ACCEPT = REPORT_FILE_RULES.extensions.map((ext) => `.${ext}`).join(",");

export type ReportFileKind = "pdf" | "word" | "powerpoint" | "excel";

export function getFileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function isAllowedReportExtension(ext: string): boolean {
  return (REPORT_FILE_RULES.extensions as readonly string[]).includes(ext);
}

export function fileKindOf(name: string): ReportFileKind | null {
  switch (getFileExtension(name)) {
    case "pdf":
      return "pdf";
    case "doc":
    case "docx":
      return "word";
    case "ppt":
    case "pptx":
      return "powerpoint";
    case "xls":
    case "xlsx":
      return "excel";
    default:
      return null;
  }
}

export type ReportFileDto = {
  id: string;
  fileName: string;
  sizeBytes: number;
  kind: ReportFileKind;
};

/** Periods (in days) the report list and the backup can look back. */
export const REPORT_PERIOD_OPTIONS = [7, 14, 30] as const;
export const BACKUP_PERIOD_OPTIONS = [30, 90, 365] as const;
export const MAX_PERIOD_DAYS = 366;

/* ── Backup vocabulary ─────────────────────────────────────── */

export const BACKUP_SCOPES = [
  "my-reports",
  "intern-reports",
  "attendance",
  "leave",
  "staff-directory",
  "full",
] as const;
export type BackupScope = (typeof BACKUP_SCOPES)[number];

/** Everything except "my-reports" is for admins only. */
export const ADMIN_ONLY_BACKUP_SCOPES: readonly BackupScope[] = [
  "intern-reports",
  "attendance",
  "leave",
  "staff-directory",
  "full",
];

/** Scopes that are not tied to a date range. */
export const UNDATED_BACKUP_SCOPES: readonly BackupScope[] = ["staff-directory"];

export const BACKUP_FORMATS = ["json", "csv"] as const;
export type BackupFormat = (typeof BACKUP_FORMATS)[number];

/** Human-readable list of what a backup never contains (shown in the UI and in the file). */
export const BACKUP_EXCLUDED_DATA = [
  "passwords and login sessions",
  "face recognition data",
  "QR codes and signing secrets",
  "GPS locations",
  "phone numbers and email addresses",
  "uploaded attachments and medical documents",
  "internal account IDs",
] as const;

/* ── Role helpers ──────────────────────────────────────────── */

/** Client-side role names (see SessionUser.role). */
export function isReportAdmin(role?: string | null): boolean {
  return role === "boss" || role === "hr" || role === "super_admin";
}

export function canSubmitReport(role?: string | null): boolean {
  return role === "intern" || role === "staff" || role === "not_yet_role";
}

/** Server-side role names (Prisma RoleName values). */
export function isReportAdminRoleName(role?: string | null): boolean {
  return role === "ADMIN" || role === "BOSS" || role === "HR" || role === "SUPER_ADMIN";
}

export function canSubmitReportRoleName(role?: string | null): boolean {
  return role === "INTERNSHIP" || role === "STAFF" || role === "NOT_YET_ROLE";
}

/* ── API data shapes ───────────────────────────────────────── */

export type InternReportDto = {
  id: string;
  userId: string;
  internName: string;
  /** YYYY-MM-DD (Phnom Penh calendar day). */
  reportDate: string;
  category: ReportCategory;
  title: string;
  /** Legacy text reports only; new reports are documents. */
  summary: string;
  blockers: string | null;
  nextPlan: string | null;
  status: ReportStatus;
  adminComment: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  files: ReportFileDto[];
};

export type InternSummaryDto = {
  userId: string;
  name: string;
  reportCount: number;
  pendingCount: number;
  lastReportDate: string | null;
};

export type ReportsResponse = {
  reports: InternReportDto[];
  /** Only returned to admins. */
  interns?: InternSummaryDto[];
  range: { from: string; to: string; days: number };
  viewer: { isAdmin: boolean };
};

export type ReportInputDto = {
  reportDate: string;
  category: ReportCategory;
  /** Optional: the server falls back to a default name. */
  title?: string;
  blockers?: string;
  nextPlan?: string;
};
