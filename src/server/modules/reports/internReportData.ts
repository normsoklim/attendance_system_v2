// src/server/modules/reports/internReportData.ts
// Data access + validation for intern daily reports and attached documents.
//
// Uses parameterised raw SQL (like the corrections module) so it works even
// when the generated Prisma client is older than schema.prisma.

import { Prisma } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import {
  MAX_PERIOD_DAYS,
  REPORT_CATEGORIES,
  REPORT_LIMITS,
  fileKindOf,
  type InternReportDto,
  type InternSummaryDto,
  type ReportCategory,
  type ReportFileDto,
  type ReportStatus,
} from "@/shared/report-backup";
import type { ValidatedUploadFile } from "./reportFiles";

/* ── Dates (Phnom Penh calendar days) ──────────────────────── */

export function todayPhnomPenh(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function shiftIsoDate(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Turns a `days` query value into a bounded [from, to] range ending today. */
export function resolveRange(rawDays: string | null, fallbackDays: number) {
  const parsed = Number(rawDays);
  const days =
    Number.isInteger(parsed) && parsed >= 1 ? Math.min(parsed, MAX_PERIOD_DAYS) : fallbackDays;
  const to = todayPhnomPenh();
  const from = shiftIsoDate(to, -(days - 1));
  return { from, to, days };
}

/* ── Validation ────────────────────────────────────────────── */

export class ReportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportValidationError";
  }
}

export type ReportInput = {
  reportDate: string;
  category: ReportCategory;
  title: string;
  summary: string;
  blockers: string | null;
  nextPlan: string | null;
};

// Removes control characters (keeps tab / newline) and normalises line endings.
function sanitizeText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

function optionalText(value: unknown, label: string, max: number): string | null {
  const text = sanitizeText(value);
  if (!text) return null;
  if (text.length > max) throw new ReportValidationError(`${label} must be ${max} characters or fewer.`);
  return text;
}

export function parseReportInput(body: unknown, fallbackTitle?: string): ReportInput {
  const data = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  if (!isIsoDate(data.reportDate)) throw new ReportValidationError("Report date is required.");
  if (data.reportDate > todayPhnomPenh()) throw new ReportValidationError("Report date cannot be in the future.");

  const category = data.category as ReportCategory;
  if (!REPORT_CATEGORIES.includes(category)) throw new ReportValidationError("Choose an area of work.");

  const rawTitle = sanitizeText(data.title);
  const title = (rawTitle || fallbackTitle || `Daily Report (${data.reportDate})`).slice(
    0,
    REPORT_LIMITS.titleMax,
  );

  return {
    reportDate: data.reportDate,
    category,
    title,
    summary: sanitizeText(data.summary),
    blockers: optionalText(data.blockers, "Problems", REPORT_LIMITS.blockersMax),
    nextPlan: optionalText(data.nextPlan, "Next plan", REPORT_LIMITS.nextPlanMax),
  };
}

export function parseComment(value: unknown): string | null {
  return optionalText(value, "Comment", REPORT_LIMITS.commentMax);
}

/** True when InternReport or InternReportFile has not been migrated into this database yet. */
export function isMissingTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /42P01/.test(message) || /relation "?(InternReport|InternReportFile)"? does not exist/i.test(message);
}

/* ── Queries ───────────────────────────────────────────────── */

type RawReportRow = {
  id: string;
  userId: string;
  internName: string;
  reportDate: string;
  category: string;
  title: string;
  summary: string;
  blockers: string | null;
  nextPlan: string | null;
  status: string;
  adminComment: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type RawFileMetaRow = {
  id: string;
  reportId: string;
  fileName: string;
  sizeBytes: number;
};

function toDto(row: RawReportRow, files: ReportFileDto[]): InternReportDto {
  return {
    id: row.id,
    userId: row.userId,
    internName: row.internName,
    reportDate: row.reportDate,
    category: (REPORT_CATEGORIES.includes(row.category as ReportCategory)
      ? row.category
      : "OTHER") as ReportCategory,
    title: row.title,
    summary: row.summary,
    blockers: row.blockers,
    nextPlan: row.nextPlan,
    status: (row.status === "REVIEWED" ? "REVIEWED" : "SUBMITTED") as ReportStatus,
    adminComment: row.adminComment,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    files,
  };
}

export type ReportFilter = {
  from: string;
  to: string;
  userId?: string;
  category?: ReportCategory;
  status?: ReportStatus;
  limit?: number;
};

export async function listInternReports(filter: ReportFilter): Promise<InternReportDto[]> {
  const limit = Math.min(Math.max(filter.limit ?? 1000, 1), 5000);
  const rows = await prisma.$queryRaw<RawReportRow[]>(Prisma.sql`
    SELECT
      r.id,
      r."userId",
      COALESCE(p.name, u.name) AS "internName",
      to_char(r."reportDate", 'YYYY-MM-DD') AS "reportDate",
      r.category,
      r.title,
      r.summary,
      r.blockers,
      r."nextPlan",
      r.status,
      r."adminComment",
      r."reviewedBy",
      r."reviewedAt",
      r."createdAt",
      r."updatedAt"
    FROM "InternReport" r
    JOIN "User" u ON u.id = r."userId"
    LEFT JOIN "Profile" p ON p."userId" = u.id
    WHERE r."reportDate" BETWEEN ${filter.from}::date AND ${filter.to}::date
    ${filter.userId ? Prisma.sql`AND r."userId" = ${filter.userId}` : Prisma.empty}
    ${filter.category ? Prisma.sql`AND r.category = ${filter.category}` : Prisma.empty}
    ${filter.status ? Prisma.sql`AND r.status = ${filter.status}` : Prisma.empty}
    ORDER BY r."reportDate" DESC, r."createdAt" DESC
    LIMIT ${limit}
  `);

  if (rows.length === 0) return [];

  const reportIds = rows.map((row) => row.id);
  const fileRows = await prisma.$queryRaw<RawFileMetaRow[]>(Prisma.sql`
    SELECT id, "reportId", "fileName", "sizeBytes"::int AS "sizeBytes"
    FROM "InternReportFile"
    WHERE "reportId" IN (${Prisma.join(reportIds)})
    ORDER BY "createdAt" ASC
  `);

  const filesByReport = new Map<string, ReportFileDto[]>();
  for (const file of fileRows) {
    const list = filesByReport.get(file.reportId) ?? [];
    list.push({
      id: file.id,
      fileName: file.fileName,
      sizeBytes: file.sizeBytes,
      kind: fileKindOf(file.fileName) ?? "pdf",
    });
    filesByReport.set(file.reportId, list);
  }

  return rows.map((row) => toDto(row, filesByReport.get(row.id) ?? []));
}

/** One row per intern (plus anyone who reported) for the admin tracking board. */
export async function summarizeInterns(from: string, to: string): Promise<InternSummaryDto[]> {
  const rows = await prisma.$queryRaw<
    Array<{
      userId: string;
      name: string;
      reportCount: number;
      pendingCount: number;
      lastReportDate: string | null;
    }>
  >(Prisma.sql`
    SELECT
      u.id AS "userId",
      COALESCE(p.name, u.name) AS name,
      COUNT(r.id)::int AS "reportCount",
      (COUNT(r.id) FILTER (WHERE r.status = 'SUBMITTED'))::int AS "pendingCount",
      to_char(MAX(r."reportDate"), 'YYYY-MM-DD') AS "lastReportDate"
    FROM "User" u
    LEFT JOIN "Profile" p ON p."userId" = u.id
    LEFT JOIN "InternReport" r
      ON r."userId" = u.id
     AND r."reportDate" BETWEEN ${from}::date AND ${to}::date
    WHERE EXISTS (
            SELECT 1
            FROM "UserRole" ur
            JOIN "Role" ro ON ro.id = ur."roleId"
            WHERE ur."userId" = u.id AND ro.name = 'INTERNSHIP'::"RoleName"
          )
       OR r.id IS NOT NULL
    GROUP BY u.id, p.name, u.name
    ORDER BY COALESCE(p.name, u.name) ASC
  `);
  return rows;
}

export async function getReportOwnership(
  id: string,
): Promise<{ userId: string; status: ReportStatus } | null> {
  const rows = await prisma.$queryRaw<Array<{ userId: string; status: string }>>(Prisma.sql`
    SELECT "userId", status FROM "InternReport" WHERE id = ${id} LIMIT 1
  `);
  const row = rows[0];
  if (!row) return null;
  return { userId: row.userId, status: row.status === "REVIEWED" ? "REVIEWED" : "SUBMITTED" };
}

export async function listReportFilesMeta(reportId: string): Promise<Array<{ id: string; fileName: string }>> {
  return prisma.$queryRaw<Array<{ id: string; fileName: string }>>(Prisma.sql`
    SELECT id, "fileName" FROM "InternReportFile" WHERE "reportId" = ${reportId} ORDER BY "createdAt" ASC
  `);
}

export async function getReportFileById(fileId: string): Promise<{
  id: string;
  reportId: string;
  ownerUserId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  data: Uint8Array;
} | null> {
  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      reportId: string;
      ownerUserId: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      data: Uint8Array;
    }>
  >(Prisma.sql`
    SELECT
      f.id,
      f."reportId",
      r."userId" AS "ownerUserId",
      f."fileName",
      f."mimeType",
      f."sizeBytes"::int AS "sizeBytes",
      f.data
    FROM "InternReportFile" f
    JOIN "InternReport" r ON r.id = f."reportId"
    WHERE f.id = ${fileId}
    LIMIT 1
  `);
  return rows[0] ?? null;
}

export async function createInternReportWithFiles(
  userId: string,
  input: ReportInput,
  files: ValidatedUploadFile[],
): Promise<string> {
  const reportId = crypto.randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "InternReport" (
        id, "userId", "reportDate", category, title, summary, blockers, "nextPlan",
        status, "createdAt", "updatedAt"
      )
      VALUES (
        ${reportId}, ${userId}, ${input.reportDate}::date, ${input.category}, ${input.title},
        ${input.summary}, ${input.blockers}, ${input.nextPlan},
        'SUBMITTED', NOW(), NOW()
      )
    `);

    for (const file of files) {
      const fileId = crypto.randomUUID();
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "InternReportFile" (
          id, "reportId", "fileName", "mimeType", "sizeBytes", data, "createdAt"
        )
        VALUES (
          ${fileId}, ${reportId}, ${file.fileName}, ${file.mimeType}, ${file.sizeBytes},
          ${file.data}, NOW()
        )
      `);
    }
  });
  return reportId;
}

export async function updateInternReportWithFiles(
  reportId: string,
  input: ReportInput,
  keepFileIds: string[],
  newFiles: ValidatedUploadFile[],
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "InternReport"
      SET "reportDate" = ${input.reportDate}::date,
          category = ${input.category},
          title = ${input.title},
          blockers = ${input.blockers},
          "nextPlan" = ${input.nextPlan},
          "updatedAt" = NOW()
      WHERE id = ${reportId}
    `);

    if (keepFileIds.length === 0) {
      await tx.$executeRaw(Prisma.sql`
        DELETE FROM "InternReportFile" WHERE "reportId" = ${reportId}
      `);
    } else {
      await tx.$executeRaw(Prisma.sql`
        DELETE FROM "InternReportFile"
        WHERE "reportId" = ${reportId}
          AND id NOT IN (${Prisma.join(keepFileIds)})
      `);
    }

    for (const file of newFiles) {
      const fileId = crypto.randomUUID();
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "InternReportFile" (
          id, "reportId", "fileName", "mimeType", "sizeBytes", data, "createdAt"
        )
        VALUES (
          ${fileId}, ${reportId}, ${file.fileName}, ${file.mimeType}, ${file.sizeBytes},
          ${file.data}, NOW()
        )
      `);
    }
  });
}

export async function deleteInternReport(id: string): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`DELETE FROM "InternReport" WHERE id = ${id}`);
}

export async function reviewInternReport(
  id: string,
  reviewerName: string,
  comment: string | null,
): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "InternReport"
    SET status = 'REVIEWED',
        "adminComment" = ${comment},
        "reviewedBy" = ${reviewerName},
        "reviewedAt" = NOW(),
        "updatedAt" = NOW()
    WHERE id = ${id}
  `);
}
