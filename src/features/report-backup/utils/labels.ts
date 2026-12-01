// src/features/report-backup/utils/labels.ts
// Translation keys for report vocabulary + a friendly error message helper.

import type { TranslationKey } from "@/app/lib/i18n/translations";
import type { ReportCategory, ReportStatus } from "@/shared/report-backup";
import { ReportApiError } from "../api/report-backup.client";

export const CATEGORY_LABEL_KEYS: Record<ReportCategory, TranslationKey> = {
  IT: "rb.cat.IT",
  LEGAL: "rb.cat.LEGAL",
  ADMIN: "rb.cat.ADMIN",
  OTHER: "rb.cat.OTHER",
};

export const STATUS_LABEL_KEYS: Record<ReportStatus, TranslationKey> = {
  SUBMITTED: "rb.status.SUBMITTED",
  REVIEWED: "rb.status.REVIEWED",
};

export function describeError(error: unknown, t: (key: TranslationKey) => string): string {
  if (error instanceof ReportApiError) {
    if (error.code === "MIGRATION_REQUIRED") return t("rb.err.migration");
    if (error.status === 401) return t("rb.err.signIn");
    if (error.status === 403) return t("rb.err.forbidden");
    return error.message || t("rb.err.generic");
  }
  return t("rb.err.generic");
}
