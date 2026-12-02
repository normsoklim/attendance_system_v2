// src/app/api/v1/intern-reports/route.ts
// Daily intern document reports.
//   GET    list reports (interns: their own; admins: everyone + tracking summary)
//   POST   intern submits a report with 1..5 document files (multipart/form-data)
//   PATCH  intern edits an unreviewed report (multipart/form-data)
//          | admin reviews a report (application/json)
//   DELETE intern deletes an unreviewed report
//
// Every handler resolves the signed-in user on the server. Roles sent by the
// browser are never trusted.

import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";
import {
  createInternReportWithFiles,
  deleteInternReport,
  getReportOwnership,
  isMissingTableError,
  listInternReports,
  listReportFilesMeta,
  parseComment,
  parseReportInput,
  ReportValidationError,
  resolveRange,
  reviewInternReport,
  summarizeInterns,
  updateInternReportWithFiles,
} from "@/server/modules/reports/internReportData";
import { deriveReportTitle, validateUploadedFiles } from "@/server/modules/reports/reportFiles";
import {
  REPORT_CATEGORIES,
  REPORT_FILE_RULES,
  REPORT_STATUSES,
  canSubmitReportRoleName,
  isReportAdminRoleName,
  type ReportCategory,
  type ReportStatus,
  type ReportsResponse,
} from "@/shared/report-backup";
import { reportQuerySchema, validateOrRespond, queryToObject } from "@/shared/validators";

export const dynamic = "force-dynamic";

function jsonError(message: string, status = 400, code?: string) {
  return Response.json({ message, code }, { status });
}

function handleError(error: unknown, label: string) {
  if (error instanceof ReportValidationError) return jsonError(error.message, 400, "INVALID");
  if (isMissingTableError(error)) {
    return jsonError(
      "The report tables are not in this database yet. Apply the new migrations first.",
      503,
      "MIGRATION_REQUIRED",
    );
  }
  console.error(`[intern-reports] ${label} failed:`, error);
  return jsonError("Something went wrong. Please try again.", 500);
}

function readFilesFromFormData(formData: FormData): File[] {
  const entries = formData.getAll("files");
  return entries.filter((entry): entry is File => entry instanceof File && entry.size > 0);
}

function readKeepFileIds(formData: FormData): string[] {
  const raw = formData.get("keepFileIds");
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return jsonError("Please sign in again.", 401);

    const isAdmin = isReportAdminRoleName(user.role);
    if (!isAdmin && !canSubmitReportRoleName(user.role)) {
      return jsonError("You do not have access to reports.", 403);
    }

    const url = new URL(request.url);

    // Validate query parameters (days / category / status / userId / id).
    const query = validateOrRespond(reportQuerySchema, queryToObject(url.searchParams));
    if (query.kind === "error") return query.response;
    const { days, category: categoryParam, status: statusParam, userId: requestedUser } = query.data;

    const range = resolveRange(days ? String(days) : null, 14);

    const reports = await listInternReports({
      from: range.from,
      to: range.to,
      // Non-admins can only ever read their own reports.
      userId: isAdmin ? requestedUser : user.id,
      category: categoryParam && REPORT_CATEGORIES.includes(categoryParam) ? categoryParam : undefined,
      status: statusParam && REPORT_STATUSES.includes(statusParam) ? statusParam : undefined,
    });

    const body: ReportsResponse = {
      reports,
      range,
      viewer: { isAdmin },
      ...(isAdmin ? { interns: await summarizeInterns(range.from, range.to) } : {}),
    };
    return Response.json(body);
  } catch (error) {
    return handleError(error, "GET");
  }
}

export async function POST(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return jsonError("Please sign in again.", 401);
    if (!canSubmitReportRoleName(user.role)) {
      return jsonError("Only interns and team members can submit reports.", 403);
    }

    const formData = await request.formData();
    const rawFiles = readFilesFromFormData(formData);
    if (rawFiles.length === 0) {
      throw new ReportValidationError("Please upload at least one PDF, Word, PowerPoint or Excel file.");
    }

    const files = await validateUploadedFiles(rawFiles);
    const reportDate = String(formData.get("reportDate") || "");
    const fallbackTitle = deriveReportTitle(
      files.map((f) => f.fileName),
      reportDate,
    );

    const input = parseReportInput(
      {
        reportDate,
        category: formData.get("category"),
        blockers: formData.get("blockers"),
        nextPlan: formData.get("nextPlan"),
      },
      fallbackTitle,
    );

    const id = await createInternReportWithFiles(user.id, input, files);
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    return handleError(error, "POST");
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return jsonError("Please sign in again.", 401);

    const contentType = request.headers.get("content-type") || "";

    // 1. Admin review (JSON)
    if (contentType.includes("application/json")) {
      const body = (await request.json().catch(() => null)) as {
        id?: unknown;
        action?: unknown;
        comment?: unknown;
      } | null;
      const id = typeof body?.id === "string" ? body.id : "";
      if (!id) return jsonError("Report id is required.");

      const report = await getReportOwnership(id);
      if (!report) return jsonError("Report not found.", 404);

      if (body?.action !== "review") {
        return jsonError("Invalid action.");
      }
      if (!isReportAdminRoleName(user.role)) return jsonError("Only admins can review reports.", 403);

      await reviewInternReport(id, user.name, parseComment(body.comment));
      return Response.json({ ok: true });
    }

    // 2. Author edit (multipart/form-data)
    const formData = await request.formData();
    const id = String(formData.get("id") || "");
    if (!id) return jsonError("Report id is required.");

    const report = await getReportOwnership(id);
    if (!report) return jsonError("Report not found.", 404);
    if (report.userId !== user.id) return jsonError("You can only edit your own reports.", 403);
    if (report.status === "REVIEWED") return jsonError("Reviewed reports can no longer be edited.", 409);

    const existingFiles = await listReportFilesMeta(id);
    const keepSet = new Set(readKeepFileIds(formData));
    const keptFiles = existingFiles.filter((file) => keepSet.has(file.id));
    const newFiles = await validateUploadedFiles(readFilesFromFormData(formData));

    const totalFiles = keptFiles.length + newFiles.length;
    if (totalFiles === 0) {
      throw new ReportValidationError("Please keep or upload at least one document file.");
    }
    if (totalFiles > REPORT_FILE_RULES.maxFiles) {
      throw new ReportValidationError(
        `You can attach up to ${REPORT_FILE_RULES.maxFiles} files per report.`,
      );
    }

    const reportDate = String(formData.get("reportDate") || "");
    const allNames = [...keptFiles.map((f) => f.fileName), ...newFiles.map((f) => f.fileName)];
    const fallbackTitle = deriveReportTitle(allNames, reportDate);

    const input = parseReportInput(
      {
        reportDate,
        category: formData.get("category"),
        blockers: formData.get("blockers"),
        nextPlan: formData.get("nextPlan"),
      },
      fallbackTitle,
    );

    await updateInternReportWithFiles(
      id,
      input,
      keptFiles.map((f) => f.id),
      newFiles,
    );
    return Response.json({ ok: true });
  } catch (error) {
    return handleError(error, "PATCH");
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return jsonError("Please sign in again.", 401);

    const id = new URL(request.url).searchParams.get("id") || "";
    if (!id) return jsonError("Report id is required.");

    const report = await getReportOwnership(id);
    if (!report) return jsonError("Report not found.", 404);
    if (report.userId !== user.id) return jsonError("You can only delete your own reports.", 403);
    if (report.status === "REVIEWED") return jsonError("Reviewed reports can no longer be deleted.", 409);

    await deleteInternReport(id);
    return Response.json({ ok: true });
  } catch (error) {
    return handleError(error, "DELETE");
  }
}
