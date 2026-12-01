// src/features/report-backup/api/report-backup.client.ts
// Browser-side helpers for the Report & Backup API routes.

import type {
  BackupFormat,
  BackupScope,
  ReportCategory,
  ReportInputDto,
  ReportStatus,
  ReportsResponse,
} from "@/shared/report-backup";

export class ReportApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ReportApiError";
  }
}

async function toApiError(response: Response): Promise<ReportApiError> {
  const payload = (await response.json().catch(() => null)) as {
    message?: string;
    code?: string;
  } | null;
  return new ReportApiError(
    payload?.message || "Something went wrong. Please try again.",
    response.status,
    payload?.code,
  );
}

export type ReportListParams = {
  days: number;
  userId?: string;
  category?: ReportCategory | "";
  status?: ReportStatus | "";
};

export async function fetchReports(params: ReportListParams): Promise<ReportsResponse> {
  const query = new URLSearchParams({ days: String(params.days) });
  if (params.userId) query.set("userId", params.userId);
  if (params.category) query.set("category", params.category);
  if (params.status) query.set("status", params.status);

  const response = await fetch(`/api/v1/intern-reports?${query.toString()}`, { cache: "no-store" });
  if (!response.ok) throw await toApiError(response);
  return (await response.json()) as ReportsResponse;
}

/** Creates a document report, or updates an unreviewed one when `id` is given. */
export async function saveReport(
  input: ReportInputDto,
  files: File[],
  options?: { id?: string; keepFileIds?: string[] },
): Promise<void> {
  const formData = new FormData();
  formData.set("reportDate", input.reportDate);
  formData.set("category", input.category);
  if (input.blockers?.trim()) formData.set("blockers", input.blockers.trim());
  if (input.nextPlan?.trim()) formData.set("nextPlan", input.nextPlan.trim());

  if (options?.id) {
    formData.set("id", options.id);
    formData.set("keepFileIds", JSON.stringify(options.keepFileIds ?? []));
  }

  for (const file of files) {
    formData.append("files", file);
  }

  const response = await fetch("/api/v1/intern-reports", {
    method: options?.id ? "PATCH" : "POST",
    body: formData,
  });
  if (!response.ok) throw await toApiError(response);
}

export function reportFileDownloadUrl(fileId: string): string {
  return `/api/v1/intern-reports/files/${encodeURIComponent(fileId)}`;
}

export async function removeReport(id: string): Promise<void> {
  const response = await fetch(`/api/v1/intern-reports?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!response.ok) throw await toApiError(response);
}

export async function reviewReport(id: string, comment: string): Promise<void> {
  const response = await fetch("/api/v1/intern-reports", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, action: "review", comment }),
  });
  if (!response.ok) throw await toApiError(response);
}

export type BackupParams = {
  scope: BackupScope;
  format: BackupFormat;
  days: number;
  userId?: string;
};

export type BackupResult = {
  blob: Blob;
  filename: string;
  recordCount: number;
};

export async function requestBackup(params: BackupParams): Promise<BackupResult> {
  const query = new URLSearchParams({
    scope: params.scope,
    format: params.format,
    days: String(params.days),
  });
  if (params.userId) query.set("userId", params.userId);

  const response = await fetch(`/api/v1/backup?${query.toString()}`, { cache: "no-store" });
  if (!response.ok) throw await toApiError(response);

  return {
    blob: await response.blob(),
    filename: response.headers.get("X-Backup-Filename") || `ann-backup_${params.scope}.${params.format}`,
    recordCount: Number(response.headers.get("X-Backup-Records") || 0),
  };
}
