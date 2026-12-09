// src/server/modules/backup/backupExport.ts
// Builds privacy-safe backup files for the Report & Backup feature.
//
// Privacy rules enforced here:
//   1. Every table is built from an explicit allow-list of columns - database
//      rows are never spread into the output.
//   2. Internal account IDs are replaced by opaque per-file references (P-001).
//   3. assertSafeColumns() rejects any column that looks like a credential,
//      contact detail, location or attachment link before a file is produced.

import { Prisma } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { listInternReports } from "@/server/modules/reports/internReportData";
import {
  BACKUP_EXCLUDED_DATA,
  type BackupFormat,
  type BackupScope,
} from "@/shared/report-backup";

type Cell = string | number | null;
type Row = Record<string, Cell>;
type Table = { key: string; columns: string[]; rows: Row[] };

export type BackupRequest = {
  scope: BackupScope;
  format: BackupFormat;
  from: string;
  to: string;
  /** Optional filter (admin: one intern). Never written to the file. */
  userId?: string;
  viewer: { id: string; name: string };
};

export type BackupFile = {
  filename: string;
  contentType: string;
  body: string;
  recordCount: number;
};

/* ── Safety net ────────────────────────────────────────────── */

const FORBIDDEN_COLUMN_PATTERN =
  /(pass(word)?|token|secret|template|encrypt|hash|credential|api[-_]?key|cookie|session|latitude|longitude|document|email|phone|address|birth|userid|photo)/i;

function assertSafeColumns(table: Table) {
  for (const column of table.columns) {
    if (FORBIDDEN_COLUMN_PATTERN.test(column)) {
      throw new Error(`Backup blocked: column "${column}" in "${table.key}" is not allowed in a backup.`);
    }
  }
}

/** Opaque stable-within-one-file reference for a person, instead of their account ID. */
function createPersonRefs() {
  const refs = new Map<string, string>();
  return (userId: string) => {
    let ref = refs.get(userId);
    if (!ref) {
      ref = `P-${String(refs.size + 1).padStart(3, "0")}`;
      refs.set(userId, ref);
    }
    return ref;
  };
}

/* ── Table builders ────────────────────────────────────────── */

const ROLE_LABELS: Record<string, string> = {
  ADMIN: "Boss",
  BOSS: "Boss",
  HR: "HR / Admin",
  INTERNSHIP: "Intern",
  NOT_YET_ROLE: "Not yet assigned",
  STAFF: "Staff",
  SUPER_ADMIN: "Super Admin",
};

async function buildReportsTable(
  key: string,
  req: BackupRequest,
  userId: string | undefined,
  personRef: (id: string) => string,
): Promise<Table> {
  const reports = await listInternReports({ from: req.from, to: req.to, userId, limit: 5000 });
  return {
    key,
    columns: [
      "ref",
      "person",
      "reportDate",
      "area",
      "title",
      "attachedFiles",
      "report",
      "problems",
      "nextPlan",
      "status",
      "adminComment",
      "reviewedBy",
    ],
    rows: reports.map((r) => ({
      ref: personRef(r.userId),
      person: r.internName,
      reportDate: r.reportDate,
      area: r.category,
      title: r.title,
      attachedFiles: r.files.length > 0 ? r.files.map((f) => f.fileName).join("; ") : null,
      report: r.summary || null,
      problems: r.blockers,
      nextPlan: r.nextPlan,
      status: r.status,
      adminComment: r.adminComment,
      reviewedBy: r.reviewedBy,
    })),
  };
}

async function buildAttendanceTable(req: BackupRequest, personRef: (id: string) => string): Promise<Table> {
  const rows = await prisma.$queryRaw<
    Array<{
      userId: string;
      person: string;
      workDate: string;
      morningIn: string | null;
      lunchOut: string | null;
      afternoonIn: string | null;
      endOut: string | null;
      status: string;
      workedMinutes: number;
      schedule: string;
    }>
  >(Prisma.sql`
    SELECT
      a."userId",
      COALESCE(p.name, u.name) AS person,
      to_char((a."workDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh')::date, 'YYYY-MM-DD') AS "workDate",
      to_char(a."morningIn" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh', 'HH24:MI') AS "morningIn",
      to_char(a."lunchOut" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh', 'HH24:MI') AS "lunchOut",
      to_char(a."afternoonIn" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh', 'HH24:MI') AS "afternoonIn",
      to_char(a."endOut" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh', 'HH24:MI') AS "endOut",
      a.status::text AS status,
      a."totalWorkingMinutes"::int AS "workedMinutes",
      a."workSchedule"::text AS schedule
    FROM "Attendance" a
    JOIN "User" u ON u.id = a."userId"
    LEFT JOIN "Profile" p ON p."userId" = u.id
    WHERE (a."workDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh')::date
          BETWEEN ${req.from}::date AND ${req.to}::date
    ORDER BY 3 DESC, 2 ASC
  `);

  return {
    key: "attendance",
    columns: [
      "ref",
      "person",
      "date",
      "morningIn",
      "lunchOut",
      "afternoonIn",
      "endOut",
      "status",
      "workedMinutes",
      "schedule",
    ],
    rows: rows.map((r) => ({
      ref: personRef(r.userId),
      person: r.person,
      date: r.workDate,
      morningIn: r.morningIn,
      lunchOut: r.lunchOut,
      afternoonIn: r.afternoonIn,
      endOut: r.endOut,
      status: r.status,
      workedMinutes: r.workedMinutes,
      schedule: r.schedule,
    })),
  };
}

// Leave reasons, manager comments and supporting documents are intentionally
// left out: they often contain private medical or family details.
async function buildLeaveTable(req: BackupRequest, personRef: (id: string) => string): Promise<Table> {
  const rows = await prisma.$queryRaw<
    Array<{
      userId: string;
      person: string;
      leaveType: string;
      startDate: string;
      endDate: string;
      days: number;
      status: string;
      requestedOn: string;
    }>
  >(Prisma.sql`
    SELECT
      l."userId",
      COALESCE(p.name, u.name) AS person,
      l.type::text AS "leaveType",
      to_char((l."startDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh')::date, 'YYYY-MM-DD') AS "startDate",
      to_char((l."endDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh')::date, 'YYYY-MM-DD') AS "endDate",
      l.days::float8 AS days,
      l.status::text AS status,
      to_char((l."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh')::date, 'YYYY-MM-DD') AS "requestedOn"
    FROM "LeaveRequest" l
    JOIN "User" u ON u.id = l."userId"
    LEFT JOIN "Profile" p ON p."userId" = u.id
    WHERE (l."startDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh')::date <= ${req.to}::date
      AND (l."endDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Phnom_Penh')::date >= ${req.from}::date
    ORDER BY 4 DESC, 2 ASC
  `);

  return {
    key: "leave",
    columns: ["ref", "person", "leaveType", "startDate", "endDate", "days", "status", "requestedOn"],
    rows: rows.map((r) => ({
      ref: personRef(r.userId),
      person: r.person,
      leaveType: r.leaveType,
      startDate: r.startDate,
      endDate: r.endDate,
      days: r.days,
      status: r.status,
      requestedOn: r.requestedOn,
    })),
  };
}

// Directory: names and work info only - no contact details or photos.
async function buildStaffTable(personRef: (id: string) => string): Promise<Table> {
  const rows = await prisma.$queryRaw<
    Array<{
      userId: string;
      person: string;
      department: string | null;
      role: string | null;
      position: string | null;
      employmentType: string | null;
      joinedOn: string;
    }>
  >(Prisma.sql`
    SELECT
      u.id AS "userId",
      COALESCE(p.name, u.name) AS person,
      d.name AS department,
      (
        SELECT ro.name::text
        FROM "UserRole" ur
        JOIN "Role" ro ON ro.id = ur."roleId"
        WHERE ur."userId" = u.id
        LIMIT 1
      ) AS role,
      p.position,
      p."employeeType" AS "employmentType",
      to_char(u."createdAt", 'YYYY-MM-DD') AS "joinedOn"
    FROM "User" u
    LEFT JOIN "Profile" p ON p."userId" = u.id
    LEFT JOIN "Department" d ON d.id = u."departmentId"
    ORDER BY COALESCE(p.name, u.name) ASC
  `);

  return {
    key: "staff-directory",
    columns: ["ref", "person", "department", "role", "position", "employmentType", "joinedOn"],
    rows: rows.map((r) => ({
      ref: personRef(r.userId),
      person: r.person,
      department: r.department,
      role: r.role ? (ROLE_LABELS[r.role] ?? r.role) : null,
      position: r.position,
      employmentType: r.employmentType,
      joinedOn: r.joinedOn,
    })),
  };
}

/* ── Serialisers ───────────────────────────────────────────── */

/** Characters that make Excel / Google Sheets treat a cell as a formula. */
const CSV_FORMULA_TRIGGER = /^[=+@\t\r]/;
/** A leading minus is only dangerous when it is not part of a plain number. */
const CSV_DANGEROUS_MINUS = /^-(?!\d)/;

function csvCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);

  let text = value;
  const isPlainNumber = /^-?\d+(?:\.\d+)?$/.test(text);
  // Stop spreadsheet apps from running text such as =HYPERLINK(...) as a formula,
  // while leaving ordinary negative numbers (e.g. -12) untouched.
  if (!isPlainNumber && (CSV_FORMULA_TRIGGER.test(text) || CSV_DANGEROUS_MINUS.test(text))) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * Turn a database column key into a human-readable header, e.g.
 * "morningIn" -> "Morning In", "workedMinutes" -> "Worked Minutes".
 * Keeps the exported sheet readable instead of exposing raw field names.
 */
function columnLabel(column: string): string {
  return column
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function tableToCsv(table: Table): string {
  const lines = [table.columns.map((column) => csvCell(columnLabel(column))).join(",")];
  for (const row of table.rows) {
    lines.push(table.columns.map((column) => csvCell(row[column] ?? null)).join(","));
  }
  // BOM keeps Khmer text readable when the file is opened in Excel.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function stamp() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(new Date())
    .reduce<Record<string, string>>((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}${parts.minute}`,
  };
}

const SCOPE_LABELS: Record<BackupScope, string> = {
  "my-reports": "my-reports",
  "intern-reports": "intern-reports",
  attendance: "attendance",
  leave: "leave",
  "staff-directory": "staff-directory",
  full: "firm-documents",
};

/* ── Public entry point ────────────────────────────────────── */

export async function buildBackupFile(req: BackupRequest): Promise<BackupFile> {
  const personRef = createPersonRefs();
  const tables: Table[] = [];

  switch (req.scope) {
    case "my-reports":
      tables.push(await buildReportsTable("reports", req, req.viewer.id, personRef));
      break;
    case "intern-reports":
      tables.push(await buildReportsTable("reports", req, req.userId, personRef));
      break;
    case "attendance":
      tables.push(await buildAttendanceTable(req, personRef));
      break;
    case "leave":
      tables.push(await buildLeaveTable(req, personRef));
      break;
    case "staff-directory":
      tables.push(await buildStaffTable(personRef));
      break;
    case "full":
      tables.push(await buildReportsTable("reports", req, undefined, personRef));
      tables.push(await buildAttendanceTable(req, personRef));
      tables.push(await buildLeaveTable(req, personRef));
      tables.push(await buildStaffTable(personRef));
      break;
  }

  tables.forEach(assertSafeColumns);

  const recordCount = tables.reduce((sum, table) => sum + table.rows.length, 0);
  const { date, time } = stamp();
  const baseName = `ann-backup_${SCOPE_LABELS[req.scope]}_${date}_${time}`;

  if (req.format === "csv" && tables.length === 1) {
    return {
      filename: `${baseName}.csv`,
      contentType: "text/csv; charset=utf-8",
      body: tableToCsv(tables[0]),
      recordCount,
    };
  }

  const payload = {
    meta: {
      app: "ANN Attendance",
      type: req.scope,
      version: 1,
      generatedAt: new Date().toISOString(),
      generatedBy: req.viewer.name,
      range: req.scope === "staff-directory" ? null : { from: req.from, to: req.to },
      recordCount,
      notIncluded: BACKUP_EXCLUDED_DATA,
    },
    data: Object.fromEntries(tables.map((table) => [table.key, table.rows])),
  };

  return {
    filename: `${baseName}.json`,
    contentType: "application/json; charset=utf-8",
    body: JSON.stringify(payload, null, 2),
    recordCount,
  };
}
