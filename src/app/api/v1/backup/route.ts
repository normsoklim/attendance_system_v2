// src/app/api/v1/backup/route.ts
// Creates a privacy-safe backup file (JSON or CSV) for the signed-in user.
//   - Interns / team members: their own reports only ("my-reports").
//   - Admins: intern reports, attendance, leave, staff directory, or a full bundle.
// The browser saves the file to the device (Downloads folder on a computer,
// Files app on a phone or tablet).

import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";
import { buildBackupFile } from "@/server/modules/backup/backupExport";
import {
  isMissingTableError,
  resolveRange,
} from "@/server/modules/reports/internReportData";
import {
  ADMIN_ONLY_BACKUP_SCOPES,
  BACKUP_FORMATS,
  BACKUP_SCOPES,
  canSubmitReportRoleName,
  isReportAdminRoleName,
  type BackupFormat,
  type BackupScope,
} from "@/shared/report-backup";

export const dynamic = "force-dynamic";

function jsonError(message: string, status = 400, code?: string) {
  return Response.json({ message, code }, { status });
}

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return jsonError("Please sign in again.", 401);

    const isAdmin = isReportAdminRoleName(user.role);
    const url = new URL(request.url);

    const scope = url.searchParams.get("scope") as BackupScope | null;
    if (!scope || !BACKUP_SCOPES.includes(scope)) return jsonError("Choose what to back up.");

    const formatParam = (url.searchParams.get("format") || "json") as BackupFormat;
    if (!BACKUP_FORMATS.includes(formatParam)) return jsonError("Unsupported file format.");
    if (scope === "full" && formatParam !== "json") {
      return jsonError("The full bundle is only available as JSON.");
    }

    if (ADMIN_ONLY_BACKUP_SCOPES.includes(scope) && !isAdmin) {
      return jsonError("Only admins can back up this data.", 403);
    }
    if (scope === "my-reports" && !isAdmin && !canSubmitReportRoleName(user.role)) {
      return jsonError("You do not have access to backups.", 403);
    }

    const range = resolveRange(url.searchParams.get("days"), 30);
    const internFilter = url.searchParams.get("userId") || undefined;

    const file = await buildBackupFile({
      scope,
      format: formatParam,
      from: range.from,
      to: range.to,
      userId: isAdmin ? internFilter : undefined,
      viewer: { id: user.id, name: user.name },
    });

    return new Response(file.body, {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Backup-Records": String(file.recordCount),
        "X-Backup-Filename": file.filename,
      },
    });
  } catch (error) {
    if (isMissingTableError(error)) {
      return jsonError(
        "The report table is not in this database yet. Apply the new migration first.",
        503,
        "MIGRATION_REQUIRED",
      );
    }
    console.error("[backup] GET failed:", error);
    return jsonError("The backup could not be created. Please try again.", 500);
  }
}
