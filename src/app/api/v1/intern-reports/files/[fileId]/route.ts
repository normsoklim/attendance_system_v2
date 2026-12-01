// src/app/api/v1/intern-reports/files/[fileId]/route.ts
// Authenticated download endpoint for an attached intern report document.
// Accessible only to the report owner or an admin (boss, HR, super_admin).

import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";
import { getReportFileById, isMissingTableError } from "@/server/modules/reports/internReportData";
import { isReportAdminRoleName } from "@/shared/report-backup";

export const dynamic = "force-dynamic";

function asciiFallbackName(fileName: string): string {
  const safe = fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\;]/g, "_").trim();
  return safe || "report-document";
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ fileId: string }> },
) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return Response.json({ message: "Please sign in again." }, { status: 401 });

    const { fileId } = await context.params;
    if (!fileId) return Response.json({ message: "File id is required." }, { status: 400 });

    const file = await getReportFileById(fileId);
    if (!file) return Response.json({ message: "File not found." }, { status: 404 });

    const isAdmin = isReportAdminRoleName(user.role);
    if (!isAdmin && file.ownerUserId !== user.id) {
      return Response.json({ message: "You do not have access to this file." }, { status: 403 });
    }

    const encodedName = encodeURIComponent(file.fileName);
    const fallbackName = asciiFallbackName(file.fileName);
    const bytes = new Uint8Array(file.data);

    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (isMissingTableError(error)) {
      return Response.json(
        { message: "The report file table is not in this database yet.", code: "MIGRATION_REQUIRED" },
        { status: 503 },
      );
    }
    console.error("[intern-reports/files] GET failed:", error);
    return Response.json({ message: "Could not download this file." }, { status: 500 });
  }
}
