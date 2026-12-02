// src/shared/validators/report.schema.ts
//
// Validation for intern report metadata and uploaded report files.
// File checks validate the browser-supplied name/size/type; content sniffing
// (magic bytes) should be added where the storage layer accepts the file.
import { z } from "zod";
import { safeTextSchema } from "./common.schema";

// These mirror REPORT_CATEGORIES / REPORT_STATUSES in @/shared/report-backup.
export const reportCategorySchema = z.enum(["ADMIN", "IT", "LEGAL", "OTHER"]);

export const reportStatusSchema = z.enum(["SUBMITTED", "REVIEWED"]);

// Allowed report file extensions and MIME types (allow-list).
export const ALLOWED_REPORT_EXTENSIONS = ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt"] as const;
export const ALLOWED_REPORT_MIME_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
] as const;

export const MAX_REPORT_FILE_SIZE = 20 * 1024 * 1024; // 20 MB

export const reportFileSchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1, "File name is required.")
    .max(255)
    .refine(
      (name) => {
        const ext = name.split(".").pop()?.toLowerCase() ?? "";
        return (ALLOWED_REPORT_EXTENSIONS as readonly string[]).includes(ext);
      },
      { message: "Unsupported file type." }
    ),
  mimeType: z
    .string()
    .trim()
    .max(128)
    .refine((mime) => (ALLOWED_REPORT_MIME_TYPES as readonly string[]).includes(mime), {
      message: "Unsupported file content type.",
    }),
  size: z
    .number()
    .int()
    .min(1, "File is empty.")
    .max(MAX_REPORT_FILE_SIZE, "File exceeds the 20MB limit."),
});

// Report create/update metadata.
export const reportSchema = z.object({
  title: safeTextSchema,
  description: z.string().trim().max(5000).optional(),
  category: reportCategorySchema.default("OTHER"),
  status: reportStatusSchema.default("SUBMITTED"),
});

// `GET /api/v1/intern-reports?days=&category=&status=&userId=`
export const reportQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).optional(),
  category: reportCategorySchema.optional(),
  status: reportStatusSchema.optional(),
  userId: z.string().trim().max(64).optional(),
  id: z.string().trim().max(64).optional(),
});

export type ReportInput = z.infer<typeof reportSchema>;
export type ReportFileInput = z.infer<typeof reportFileSchema>;