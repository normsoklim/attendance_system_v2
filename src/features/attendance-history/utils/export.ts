// src/features/attendance-history/utils/export.ts
// Shared export utilities for attendance dashboard and history pages

import { formatWorkingHours } from "@/server/modules/attendance/utils/workingHours";
import {
  buildXlsxBlob,
  saveBlob,
  toXlsxFilename,
  XS,
  XLSX_MAX_ROWS_PER_SHEET,
  type XlsxCellSpec,
  type XlsxRowSpec,
  type XlsxSheetSpec,
} from "./xlsx";

export type ExportCell = string | number;
export type ExportRow = ExportCell[];

function escapeHtml(value: string | number): string {
  return String(value)
    .replace(/&/g, "&" + "amp;")
    .replace(/</g, "&" + "lt;")
    .replace(/>/g, "&" + "gt;")
    .replace(/"/g, "&" + "quot;")
    .replace(/'/g, "&" + "#039;");
}

/** Characters that make Excel / Google Sheets treat a cell as a formula. */
const CSV_FORMULA_TRIGGER = /^[=+@\t\r]/;
/** A leading minus is only dangerous when it is not part of a plain number. */
const CSV_DANGEROUS_MINUS = /^-(?!\d)/;

/**
 * Serialise a single CSV cell.
 *
 * - Values are only wrapped in quotes when they actually need it (delimiter,
 *   quote or line break), which keeps the file readable in a plain text editor.
 * - Cells that would be interpreted as a spreadsheet formula are prefixed with
 *   a single quote to prevent CSV / formula injection.
 */
function csvCell(value: ExportCell): string {
  let text = value === null || value === undefined ? "" : String(value);

  const isPlainNumber = typeof value === "number" || /^-?\d+(?:\.\d+)?$/.test(text);
  const isPlaceholder = text === "-" || text === "—";
  if (
    !isPlainNumber &&
    !isPlaceholder &&
    (CSV_FORMULA_TRIGGER.test(text) || CSV_DANGEROUS_MINUS.test(text))
  ) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export type CsvOptions = {
  /** Minimum number of columns. Shorter rows are padded so every line lines up. */
  columns?: number;
  /**
   * Drop trailing empty cells so the file stays as narrow as possible — this
   * keeps the export within the printable width of an A4 page. Data rows are
   * unaffected because they are already full width.
   */
  trimTrailingEmpty?: boolean;
};

/**
 * Download data as a clean, spreadsheet-friendly CSV file.
 *
 * Data rows are padded to the same width so the output renders as a tidy,
 * rectangular grid in Excel / Google Sheets instead of a ragged block. Trailing
 * empty cells are trimmed so the file stays compact and prints within A4. Rows
 * are separated with CRLF (the CSV standard) and the file is prefixed with a
 * UTF-8 BOM so non-ASCII names display correctly.
 */
export function downloadCsv(filename: string, rows: ExportRow[], options: CsvOptions = {}): void {
  const width = Math.max(options.columns ?? 0, 1, ...rows.map((row) => row.length));
  const trim = options.trimTrailingEmpty ?? true;

  const lines = rows.map((row) => {
    const cells = row.map(csvCell);
    while (cells.length < width) cells.push("");
    if (trim) {
      while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
    }
    return cells.join(",");
  });

  const csv = lines.join("\r\n") + "\r\n";
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 150);
}

/**
 * Clean, modern CSV layout shared by the dashboard and history exports.
 *
 * Layout (no ragged packed meta rows, no TOTAL row full of empty cells):
 *
 *   Attendance System
 *   <title>
 *   <subtitle>
 *   <blank>
 *   Report Date: Monday, 9 December 2026
 *   Department: All Departments
 *   Records: 42
 *   Generated: 9 Dec 2026, 3:30 PM
 *   <blank>
 *   No.,Employee,Department,Date,Check In,...,Status,Note
 *   1,...
 *   <blank>
 *   Summary
 *   Total Records,42
 *   Present,30
 *   ...
 *
 * Meta lines are a single `Label: Value` cell in column A, so in Excel /
 * Google Sheets the text spills cleanly across the empty neighbouring cells
 * instead of being truncated in a narrow column. The data block itself is a
 * pure rectangular table (header row + full-width rows, ISO dates, empty —
 * not "-" — for missing scans) so it can be sorted, filtered and charted
 * immediately. Totals live in a Label/Value summary block below the table.
 */
export type ModernCsvSpec = {
  title: string;
  subtitle?: string;
  meta?: { label: string; value: string }[];
  headers: string[];
  rows: ExportRow[];
  summary?: { label: string; value: ExportCell }[];
  footer?: string;
};

export function buildModernCsvMatrix({
  title,
  subtitle,
  meta = [],
  headers,
  rows,
  summary = [],
  footer,
}: ModernCsvSpec): ExportRow[] {
  const matrix: ExportRow[] = [[title]];
  if (subtitle) matrix.push([subtitle]);
  if (meta.length > 0) {
    matrix.push([]);
    for (const item of meta) {
      if (item.value !== "" && item.value !== undefined && item.value !== null) {
        matrix.push([`${item.label}: ${item.value}`]);
      }
    }
  }
  matrix.push([], [...headers], ...rows);
  if (summary.length > 0) {
    matrix.push([], ["Summary"]);
    for (const item of summary) matrix.push([item.label, item.value]);
  }
  if (footer) matrix.push([], [footer]);
  return matrix;
}

export function downloadModernCsv(filename: string, spec: ModernCsvSpec): void {
  downloadCsv(filename, buildModernCsvMatrix(spec), { columns: spec.headers.length });
}

/**
 * Download data as a real Excel (.xlsx) workbook.
 *
 * This used to emit an HTML table in an ".xls" blob: uncompressed, and capped
 * at the legacy 65,536-row sheet limit, so large exports became huge files
 * Excel could not open. It now writes a compressed OOXML workbook (see
 * ./xlsx), splitting into extra sheets past Excel's per-sheet row limit.
 * The first row is rendered as the styled title, blank rows as spacers, and
 * remaining rows get zebra striping; numeric cells stay numeric.
 */
export async function downloadExcel(
  filename: string,
  sheetName: string,
  rows: ExportRow[]
): Promise<void> {
  const width = Math.max(1, ...rows.map((row) => row.length));

  // Size each column from its longest cell so the sheet opens at a sane width.
  const columnWidths = Array.from({ length: width }, (_, col) => {
    let max = 10;
    for (const row of rows) {
      const value = row[col];
      if (value !== null && value !== undefined) {
        max = Math.max(max, String(value).length);
      }
    }
    // Cap at 32 so one long column (e.g. Note) cannot force the whole sheet
    // to shrink when Excel fits it to one Letter/A4 page wide (see xlsx.ts
    // pageSetup: A4 landscape, fitToWidth=1).
    return Math.min(32, Math.max(10, max + 2));
  });

  const sheets: XlsxSheetSpec[] = [];
  const totalRows = Math.max(rows.length, 1);
  for (let start = 0; start < totalRows; start += XLSX_MAX_ROWS_PER_SHEET) {
    const chunk = rows.slice(start, start + XLSX_MAX_ROWS_PER_SHEET);
    const xlsxRows: XlsxRowSpec[] = chunk.map((row, rowIndex) => {
      const globalIndex = start + rowIndex;
      const isTitle = globalIndex === 0;
      const isBlank = row.every((cell) => cell === "" || cell === null || cell === undefined);
      if (isTitle) {
        // Span the title across the full table width.
        return [
          {
            value: row[0] === null || row[0] === undefined ? "" : String(row[0]),
            style: XS.title,
            mergeAcross: width > 1 ? width - 1 : undefined,
          },
        ];
      }
      if (isBlank) {
        return [{ value: "", style: XS.spacer }];
      }
      const alt = globalIndex % 2 === 0;
      return row.map((cell) => {
        const value = cell === null || cell === undefined ? "" : cell;
        const numeric = typeof value === "number" && Number.isFinite(value);
        return {
          value,
          style: numeric ? (alt ? XS.numAlt : XS.num) : alt ? XS.textAlt : XS.text,
        };
      });
    });
    sheets.push({
      name: sheets.length === 0 ? sheetName : `${sheetName} (${sheets.length + 1})`,
      rows: xlsxRows,
      columnWidths,
    });
  }

  const blob = await buildXlsxBlob(sheets);
  saveBlob(blob, toXlsxFilename(filename));
}

/*──────────────────────────────────────────────────────────────*/
//  PDF colour palette — always the light theme
//  The generated report HTML is rendered off-screen inside the app page
//  (html2canvas) or in a print window. In dark mode it used to inherit
//  the app's light text colour on a hard-coded white page (and the
//  capture container forced a white background), so the exported PDF
//  looked washed out / unreadable. The PDF now always uses the same
//  clean light colours as in light mode, whatever theme the app is in:
//  every generator and the canvas capture take their colours from this
//  palette instead of inheriting the app's dark-mode colours.
/*──────────────────────────────────────────────────────────────*/

export type PdfPalette = {
  /** Page / sheet background. */
  page: string;
  /** Table body background (odd rows). */
  surface: string;
  /** Meta cards and zebra (even) rows. */
  metaBg: string;
  zebraBg: string;
  ink: string;
  muted: string;
  footer: string;
  line: string;
  lineLight: string;
  brandGradient: string;
  brandKicker: string;
  brandSub: string;
  /** Metric values. */
  accent: string;
  headerBg: string;
  totalBg: string;
  /** Cell borders / header-cell background of the plain table PDF. */
  cellBorder: string;
  thBg: string;
};

/** The one PDF palette: identical in light and dark mode (always light). */
export function getPdfPalette(): PdfPalette {
  return {
    page: "#ffffff",
    surface: "#ffffff",
    metaBg: "#f6faf8",
    zebraBg: "#f7fbf9",
    ink: "#14211d",
    muted: "#6a7f76",
    footer: "#9aa8a2",
    line: "#e2ebe7",
    lineLight: "#eef3f1",
    brandGradient: "linear-gradient(135deg, #073b2b 0%, #086444 60%, #0a8a5a 100%)",
    brandKicker: "#bfe9d8",
    brandSub: "#d7f0e6",
    accent: "#0b6b4f",
    headerBg: "#0b6b4f",
    totalBg: "#e6f0ec",
    cellBorder: "#999999",
    thBg: "#f2f2f2",
  };
}

/**
 * Open a generated HTML report in a new tab for printing / saving as PDF.
 *
 * The previous flow used `window.open("about:blank")` + `document.write()` +
 * auto-print on load. That silently fails in modern browsers: popup blockers
 * return null, `document.write` on an already-loaded blank window can leave
 * a blank tab, and auto-print without a user gesture is blocked in Safari.
 * Instead the HTML is served from a Blob URL (opened synchronously from the
 * click handler, so popup blockers allow it), auto-prints on load, and also
 * shows a "Print / Save as PDF" button as a guaranteed fallback. If the
 * popup is still blocked, the HTML report is downloaded as a file so the
 * user can open it and print to PDF from there.
 */
function openPrintHtml(html: string, filename: string): void {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const printWindow = window.open(url, "_blank");
  if (!printWindow) {
    saveBlob(blob, filename.replace(/\.pdf$/i, ".html"));
    URL.revokeObjectURL(url);
    alert(
      "Popup blocked by your browser. The report was downloaded as an HTML file instead — open it and choose Print > Save as PDF. Or allow popups for this site and try exporting PDF again."
    );
    return;
  }
  // Keep the blob alive until the new tab has loaded and printed.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Render a generated HTML report to a real .pdf file and download it.
 *
 * The report markup is rendered off-screen at A4-landscape width (1122px),
 * captured with html2canvas (so Khmer/Latin text renders with the app's
 * loaded fonts exactly as on screen), sliced into A4 landscape pages, and
 * saved with jsPDF — a direct file download like CSV/Excel, with no popup
 * or print dialog involved. Both libraries are lazy-loaded so they only
 * cost bundle size when a PDF is actually exported.
 */
async function downloadPdfFromHtmlDocument(html: string, filename: string): Promise<void> {
  const [{ jsPDF }, html2canvasModule] = await Promise.all([
    import("jspdf"),
    import("html2canvas"),
  ]);
  const html2canvas = html2canvasModule.default;

  const parsed = new DOMParser().parseFromString(html, "text/html");
  parsed.querySelectorAll("script, .print-btn").forEach((node) => node.remove());

  // Always capture with the light PDF palette, even in dark mode: pin the
  // container to light colours so it cannot inherit the app's dark-mode
  // text colour (light text on the white page = washed-out PDF).
  const palette = getPdfPalette();
  const container = document.createElement("div");
  container.setAttribute("data-theme", "light");
  container.style.cssText = `position:fixed;left:-10000px;top:0;width:1122px;background:${palette.page};color:${palette.ink};color-scheme:light;z-index:-1;`;
  const style = document.createElement("style");
  style.textContent = parsed.head.querySelector("style")?.textContent ?? "";
  container.appendChild(style);
  container.appendChild(parsed.body.cloneNode(true));
  document.body.appendChild(container);

  try {
    await document.fonts.ready;
    const canvas = await html2canvas(container, {
      scale: 2,
      backgroundColor: palette.page,
      logging: false,
    });

    // A4 landscape: 297 x 210 mm. Slice the capture into pages, breaking at
    // table-row boundaries so a row is never cut in half across pages.
    const pageWidthMm = 297;
    const pageHeightMm = 210;
    const maxSliceHeightPx = Math.floor((canvas.width * pageHeightMm) / pageWidthMm);

    const containerTop = container.getBoundingClientRect().top;
    const scaleY = container.offsetHeight > 0 ? canvas.height / container.offsetHeight : 1;
    const rowTops = Array.from(container.querySelectorAll("tbody tr")).map((row) =>
      Math.round((row.getBoundingClientRect().top - containerTop) * scaleY)
    );
    const boundaries: number[] = [0];
    let sliceStart = 0;
    while (sliceStart < canvas.height) {
      const limit = sliceStart + maxSliceHeightPx;
      if (limit >= canvas.height) {
        boundaries.push(canvas.height);
        break;
      }
      let cut = limit;
      for (const top of rowTops) {
        if (top > sliceStart && top <= limit) cut = top;
      }
      if (cut <= sliceStart) cut = limit;
      boundaries.push(cut);
      sliceStart = cut;
    }

    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    for (let page = 0; page < boundaries.length - 1; page++) {
      if (page > 0) doc.addPage("a4", "landscape");
      const sliceTop = boundaries[page];
      const sliceHeight = boundaries[page + 1] - sliceTop;
      const slice = document.createElement("canvas");
      slice.width = canvas.width;
      slice.height = sliceHeight;
      const ctx = slice.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable");
      ctx.fillStyle = palette.page;
      ctx.fillRect(0, 0, slice.width, slice.height);
      ctx.drawImage(canvas, 0, sliceTop, canvas.width, sliceHeight, 0, 0, slice.width, sliceHeight);
      const sliceHeightMm = (sliceHeight * pageWidthMm) / canvas.width;
      doc.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, pageWidthMm, sliceHeightMm);
    }
    doc.save(filename);
  } finally {
    container.remove();
  }
}

/**
 * Export a report as a downloadable PDF file; if rendering the PDF fails
 * for any reason, fall back to opening the print page (Save as PDF there).
 */
function exportPdf(html: string, filename: string): void {
  void downloadPdfFromHtmlDocument(html, filename).catch(() => openPrintHtml(html, filename));
}

/** Script + button injected into every print page: auto-print on load, with a
 *  manual button (a direct user gesture) if the browser blocks auto-print. */
const PRINT_PAGE_SCRIPT = `
  <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
  <script>
    window.addEventListener("load", function () {
      setTimeout(function () { window.print(); }, 250);
    });
    window.addEventListener("afterprint", function () { window.close(); });
  </script>`;

/** CSS for the fallback print button (hidden when actually printing). */
const PRINT_BUTTON_CSS = `
  .print-btn {
    display: block; margin: 0 auto 16px; padding: 10px 22px;
    border: 0; border-radius: 10px; background: #0b6b4f; color: #fff;
    font: 700 13px "Inter", "Segoe UI", Arial, sans-serif; cursor: pointer;
  }
  .print-btn:hover { background: #086444; }
  @media print { .print-btn { display: none; } }`;

/**
 * Print data as a PDF-like document using the browser's print dialog.
 */
export function printTableAsPdf({
  filename,
  title,
  subtitle,
  headers,
  rows,
}: {
  filename: string;
  title: string;
  subtitle: string;
  headers: string[];
  rows: ExportRow[];
}): void {
  const p = getPdfPalette();
  const html = `
    <!DOCTYPE html>
    <html data-theme="light">
    <head>
      <meta charset="utf-8" />
      <title>${escapeHtml(title || filename)}</title>
      <style>
        @page { size: A4; margin: 1cm; }
        body { font-family: Arial, sans-serif; font-size: 12px; color: ${p.ink}; background: ${p.page}; }
        h1 { font-size: 18px; margin: 0 0 4px 0; }
        h2 { font-size: 14px; margin: 0 0 16px 0; color: ${p.muted}; }
        table { border-collapse: collapse; width: 100%; margin-top: 8px; background: ${p.surface}; color: ${p.ink}; }
        th, td { border: 1px solid ${p.cellBorder}; padding: 4px 6px; text-align: left; font-size: 11px; }
        th { background: ${p.thBg}; font-weight: bold; }
        .footer { margin-top: 24px; font-size: 10px; color: ${p.footer}; }
        ${PRINT_BUTTON_CSS}
      </style>
    </head>
    <body>
      <h1>${escapeHtml(title)}</h1>
      <h2>${escapeHtml(subtitle)}</h2>
      <table>
        <thead>
          <tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (row) =>
                `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`
            )
            .join("")}
        </tbody>
      </table>
      <div class="footer">Generated by Attendance System</div>
      ${PRINT_PAGE_SCRIPT}
    </body>
    </html>
  `;

  exportPdf(html, filename);
}

/**
 * Branded, print-ready PDF for a generic table (used by the dashboard export).
 * Mirrors the history screen's report PDF UI: green gradient header, meta cards,
 * optional metric cards and a zebra table with a totals row.
 */
export function printStyledTablePdf({
  filename,
  kicker,
  title,
  subtitle,
  meta = [],
  metrics = [],
  headers,
  rows,
  totals,
  numericColumns = [],
}: {
  filename: string;
  kicker: string;
  title: string;
  subtitle: string;
  meta?: { label: string; value: string }[];
  metrics?: { label: string; value: string | number }[];
  headers: string[];
  rows: ExportRow[];
  totals?: ExportRow;
  /** Column indexes rendered centered with a numeric badge. */
  numericColumns?: number[];
}): void {
  const p = getPdfPalette();
  const isNumericCol = (index: number) => numericColumns.includes(index);

  const bodyRows = rows
    .map((row) => {
      const cells = row
        .map((cell, index) =>
          isNumericCol(index)
            ? `<td class="num">${escapeHtml(cell)}</td>`
            : `<td>${escapeHtml(cell)}</td>`
        )
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");

  const footRow = totals
    ? `<tr class="total">${totals
        .map((cell, index) =>
          isNumericCol(index)
            ? `<td class="num">${escapeHtml(cell)}</td>`
            : `<td>${escapeHtml(cell)}</td>`
        )
        .join("")}</tr>`
    : "";

  const metaHtml = meta.length
    ? `<div class="meta">${meta
        .map(
          (item) =>
            `<div><strong>${escapeHtml(item.label)}</strong><span>${escapeHtml(item.value)}</span></div>`
        )
        .join("")}</div>`
    : "";

  const metricsHtml = metrics.length
    ? `<div class="metrics">${metrics
        .map(
          (item) =>
            `<div class="metric"><strong>${escapeHtml(item.value)}</strong><span>${escapeHtml(item.label)}</span></div>`
        )
        .join("")}</div>`
    : "";

  const html = `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${escapeHtml(filename)}</title>
        <style>
          * { box-sizing: border-box; }
          html, body { margin: 0; padding: 0; }
          body {
            font-family: "Inter", "Segoe UI", Arial, sans-serif;
            background: ${p.page};
            color: ${p.ink};
            font-size: 12px;
            line-height: 1.5;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .sheet { padding: 28px 32px 24px; background: ${p.page}; color: ${p.ink}; }
          .brand {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 24px;
            padding: 20px 24px;
            border-radius: 12px;
            background: linear-gradient(135deg, #073b2b 0%, #086444 60%, #0a8a5a 100%);
            color: #ffffff;
          }
          .brand-kicker {
            margin: 7px 0 0;
            font-size: 10px;
            font-weight: 700;
            letter-spacing: 0.14em;
            text-transform: uppercase;
            color: #bfe9d8;
            white-space: nowrap;
          }
          .brand-title { margin: 0; font-size: 21px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.2; color: #ffffff; }
          .brand-sub { margin: 4px 0 0; font-size: 11px; color: #d7f0e6; }
          .brand-mark { display: none; }
          .meta { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 16px 0; }
          .meta div { background: #f6faf8; padding: 10px 12px; border-radius: 8px; }
          .meta strong {
            display: block;
            font-size: 9px;
            font-weight: 700;
            letter-spacing: 0.06em;
            text-transform: uppercase;
            color: #6a7f76;
            margin-bottom: 4px;
          }
          .meta span { font-size: 12px; font-weight: 700; color: #14211d; font-variant-numeric: tabular-nums; }
          .metrics { display: grid; grid-template-columns: repeat(${Math.max(metrics.length, 1)}, 1fr); gap: 8px; margin: 14px 0 18px; }
          .metric {
            padding: 10px 8px 12px;
            text-align: center;
            border-bottom: 1px solid #e2ebe7;
          }
          .metric strong { display: block; font-size: 18px; color: #0b6b4f; font-variant-numeric: tabular-nums; }
          .metric span { font-size: 10px; color: #6a7f76; font-weight: 600; }
          .table-shell { border: 1px solid #e2ebe7; border-radius: 12px; overflow: hidden; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; background: ${p.surface}; color: ${p.ink}; }
          thead { display: table-header-group; }
          thead th {
            background: #0b6b4f;
            color: #ffffff;
            font-weight: 700;
            text-align: left;
            padding: 9px 11px;
            font-size: 10px;
            letter-spacing: 0.08em;
            text-transform: uppercase;
          }
          tbody td { padding: 8px 11px; border-top: 1px solid #eef3f1; vertical-align: top; }
          tbody tr:nth-child(even) { background: #f7fbf9; }
          td.num, th.num { text-align: right; }
          tfoot tr.total td {
            font-weight: 700;
            background: #e6f0ec;
            border-top: 2px solid #0b6b4f;
            padding: 9px 11px;
          }
          .footer {
            margin-top: 18px;
            display: flex;
            justify-content: space-between;
            font-size: 9px;
            color: #9aa8a2;
            border-top: 1px solid #eef3f1;
            padding-top: 8px;
          }
          ${PRINT_BUTTON_CSS}
          @page { size: A4 landscape; margin: 12mm; }
        </style>
      </head>
      <body>
        <div class="sheet">
          <div class="brand">
            <div>
              <h1 class="brand-title">${escapeHtml(title)}</h1>
              <p class="brand-sub">${escapeHtml(subtitle)}</p>
            </div>
            <p class="brand-kicker">${escapeHtml(kicker)}</p>
          </div>
          ${metaHtml}
          ${metricsHtml}
          <div class="table-shell">
            <table>
              <thead><tr>${headers.map((header, index) => `<th class="${isNumericCol(index) ? "num" : ""}">${escapeHtml(header)}</th>`).join("")}</tr></thead>
              <tbody>${bodyRows}</tbody>
              ${totals ? `<tfoot>${footRow}</tfoot>` : ""}
            </table>
          </div>
          <div class="footer">
            <span>Generated by Attendance System</span>
            <span>${escapeHtml(new Date().toLocaleString("en-GB"))}</span>
          </div>
        </div>
        ${PRINT_PAGE_SCRIPT}
      </body>
    </html>`;

  exportPdf(html, filename);
}

export type ReportGranularity = "daily" | "weekly" | "monthly" | "yearly";
export type ReportFormat = "excel" | "csv" | "pdf";
export type ReportScope = "all" | "selected";

export const REPORT_GROUP_LABELS: Record<ReportGranularity, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

export type ReportRow = {
  period: string;
  periodLabel: string;
  staffName: string;
  department: string;
  present: number;
  late: number;
  absent: number;
  permission: number;
  expected: number;
  rate: number;
  /** Total worked minutes across the bucket (complete scans only). */
  workingMinutes: number;
};

export type ReportTotals = {
  present: number;
  late: number;
  absent: number;
  permission: number;
  expected: number;
  rate: number;
  workingMinutes: number;
};

export type ReportMeta = {
  title: string;
  groupLabel: string;
  rangeLabel: string;
  usersLabel: string;
  generatedAt: string;
};

export const REPORT_HEADERS = [
  "Period",
  "Employee",
  "Department",
  "Present",
  "Late",
  "Absent",
  "Permission",
  "Expected",
  "Rate",
  "Working Hours",
];

function reportRowCells(row: ReportRow): ExportRow {
  return [
    row.periodLabel,
    row.staffName,
    row.department,
    row.present,
    row.late,
    row.absent,
    row.permission,
    row.expected,
    `${row.rate}%`,
    formatWorkingHours(row.workingMinutes),
  ];
}

function reportTotalsCells(totals: ReportTotals): ExportRow {
  return ["TOTAL", "", "", totals.present, totals.late, totals.absent, totals.permission, totals.expected, `${totals.rate}%`, formatWorkingHours(totals.workingMinutes)];
}

/**
 * CSV-only headers, sized to fit ONE Letter/A4 page wide when the file is
 * opened in Excel/Sheets at default column widths (a CSV cannot carry column
 * widths or page setup — that lives in the .xlsx/.pdf exports, which are set
 * to A4 landscape, fit-to-1-page-wide). To fit: a single human-readable
 * Period column (the ISO key duplicated it), no Expected column
 * (Present+Late+Absent; the total stays in the Summary block), and short
 * headers. 10 narrow columns fit Letter/A4 portrait and landscape alike.
 * The rate stays numeric under a "(%)" header so it can be sorted/charted.
 * Excel/PDF keep REPORT_HEADERS.
 */
export const REPORT_CSV_HEADERS = [
  "No.",
  "Period",
  "Employee",
  "Department",
  "Present",
  "Late",
  "Absent",
  "Perm.",
  "Rate (%)",
  "Work Hrs",
];

/**
 * Clean, modern CSV for the history report: branded title block, one
 * `Label: Value` meta line per row, a pure rectangular data table, then a
 * Label/Value summary block — no packed meta rows or empty-cell TOTAL row.
 */
export function downloadCsvReport({
  filename,
  meta,
  rows,
  totals,
}: {
  filename: string;
  meta: ReportMeta;
  rows: ReportRow[];
  totals: ReportTotals;
}) {
  downloadModernCsv(filename, {
    title: "Attendance System",
    subtitle: meta.title,
    meta: [
      { label: "Group by", value: meta.groupLabel },
      { label: "Range", value: meta.rangeLabel },
      { label: "Users", value: meta.usersLabel },
      { label: "Generated", value: meta.generatedAt },
    ],
    headers: REPORT_CSV_HEADERS,
    rows: rows.map((row, index) => [
      index + 1,
      row.periodLabel,
      row.staffName,
      row.department === "-" ? "" : row.department,
      row.present,
      row.late,
      row.absent,
      row.permission,
      row.rate,
      formatWorkingHours(row.workingMinutes),
    ]),
    summary: [
      { label: "Total Present", value: totals.present },
      { label: "Total Late", value: totals.late },
      { label: "Total Absent", value: totals.absent },
      { label: "Total Permission", value: totals.permission },
      { label: "Total Expected", value: totals.expected },
      { label: "Overall Attendance Rate (%)", value: totals.rate },
      { label: "Total Working Hours", value: formatWorkingHours(totals.workingMinutes) },
    ],
    footer: `Generated by Attendance System · ${new Date().toLocaleString("en-GB")}`,
  });
}

/**
 * Excel (.xlsx) export with a styled title, header and totals.
 *
 * Writes a real compressed OOXML workbook (see ./xlsx) instead of the old
 * uncompressed SpreadsheetML ".xls" blob, which grew to tens of megabytes
 * and hit the legacy 65,536-row limit on large ranges — Excel then refused
 * to open it. Data is split across extra sheets (each repeating the banner
 * + header block) before Excel's 1,048,576-row per-sheet limit, and the
 * totals row is written once, on the last sheet.
 */
export async function downloadExcelReport({
  filename,
  sheetName,
  meta,
  rows,
  totals,
}: {
  filename: string;
  sheetName: string;
  meta: ReportMeta;
  rows: ReportRow[];
  totals: ReportTotals;
}): Promise<void> {
  const cell = (
    value: ExportCell,
    style: number,
    mergeAcross?: number
  ): XlsxCellSpec => ({ value, style, mergeAcross });

  // Rows 1-8: banner, title, subtitle, meta block and column header. The
  // meta block spans exactly the 10 table columns (1+2 + 1+2 + 1+3).
  const headerBlock: XlsxRowSpec[] = [
    [cell("ATTENDANCE REPORT", XS.banner, 9)],
    [cell(meta.title, XS.title, 9)],
    [cell(`${meta.groupLabel} · ${meta.rangeLabel}`, XS.subtitle, 9)],
    [cell("", XS.spacer)],
    [
      cell("GROUP BY", XS.metaLabel),
      cell(meta.groupLabel, XS.metaValue, 1),
      cell("RANGE", XS.metaLabel),
      cell(meta.rangeLabel, XS.metaValue, 1),
      cell("USERS", XS.metaLabel),
      cell(meta.usersLabel, XS.metaValue, 2),
    ],
    [cell("GENERATED", XS.metaLabel), cell(meta.generatedAt, XS.metaValue, 8)],
    [cell("", XS.spacer)],
    REPORT_HEADERS.map((header) => cell(header, XS.header)),
  ];

  const totalsCells = reportTotalsCells(totals);
  const totalsBlock: XlsxRowSpec[] = [
    [cell("", XS.totalLabel)],
    [
      cell(totalsCells[0] as ExportCell, XS.totalLabel, 2),
      cell(totalsCells[3] as ExportCell, XS.totalNum),
      cell(totalsCells[4] as ExportCell, XS.totalNum),
      cell(totalsCells[5] as ExportCell, XS.totalNum),
      cell(totalsCells[6] as ExportCell, XS.totalNum),
      cell(totalsCells[7] as ExportCell, XS.totalNum),
      cell(totalsCells[8] as ExportCell, XS.totalNum),
      cell(totalsCells[9] as ExportCell, XS.totalNum),
    ],
  ];

  const toXlsxRow = (row: ReportRow, index: number): XlsxRowSpec => {
    const alt = index % 2 === 1;
    const textStyle = alt ? XS.textAlt : XS.text;
    const numStyle = alt ? XS.numAlt : XS.num;
    const cells = reportRowCells(row);
    return [
      cell(cells[0] as ExportCell, textStyle),
      cell(cells[1] as ExportCell, textStyle),
      cell(cells[2] as ExportCell, textStyle),
      cell(cells[3] as ExportCell, numStyle),
      cell(cells[4] as ExportCell, numStyle),
      cell(cells[5] as ExportCell, numStyle),
      cell(cells[6] as ExportCell, numStyle),
      cell(cells[7] as ExportCell, numStyle),
      cell(cells[8] as ExportCell, numStyle),
      cell(cells[9] as ExportCell, numStyle),
    ];
  };

  const capacity =
    XLSX_MAX_ROWS_PER_SHEET - headerBlock.length - totalsBlock.length;
  const sheets: XlsxSheetSpec[] = [];
  const chunkCount = Math.max(1, Math.ceil(rows.length / capacity));
  for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
    const start = chunkIndex * capacity;
    const chunkRows = rows
      .slice(start, start + capacity)
      .map((row, i) => toXlsxRow(row, start + i));
    const isLast = chunkIndex === chunkCount - 1;
    sheets.push({
      name:
        chunkIndex === 0 ? sheetName : `${sheetName} (${chunkIndex + 1})`,
      rows: [
        ...headerBlock,
        ...chunkRows,
        ...(isLast ? totalsBlock : []),
      ],
      // Character-unit widths, roughly matching the old point widths.
      columnWidths: [16, 24, 18, 10, 10, 12, 13, 11, 9, 14],
      printTitleRows: headerBlock.length,
    });
  }

  const blob = await buildXlsxBlob(sheets);
  saveBlob(blob, toXlsxFilename(filename));
}

/** Clean, print-ready PDF report with meta, summary cards and a zebra table. */
export function printReportPdf({
  filename,
  meta,
  headers,
  rows,
  totals,
}: {
  filename: string;
  meta: ReportMeta;
  headers: string[];
  rows: ReportRow[];
  totals: ReportTotals;
}) {
  const p = getPdfPalette();
  const bodyRows = rows.map((row) => {
    const cells = reportRowCells(row);
    return `<tr>${cells
      .map((cell, index) =>
        index >= 3
          ? `<td class="num">${escapeHtml(cell)}</td>`
          : `<td>${escapeHtml(cell)}</td>`
      )
      .join("")}</tr>`;
  }).join("");

  const totalsCells = reportTotalsCells(totals);
  const footRow = `<tr class="total"><td>${escapeHtml(totalsCells[0])}</td><td></td><td></td>${totalsCells
    .slice(3)
    .map((cell) => `<td class="num">${escapeHtml(cell)}</td>`)
    .join("")}</tr>`;

  const summary = [
    { label: "Present", value: totals.present },
    { label: "Late", value: totals.late },
    { label: "Absent", value: totals.absent },
    { label: "Permission", value: totals.permission },
    { label: "Attendance rate", value: `${totals.rate}%` },
    { label: "Working hours", value: formatWorkingHours(totals.workingMinutes) },
  ]
    .map((item) => `<div class="metric"><strong>${escapeHtml(item.value)}</strong><span>${escapeHtml(item.label)}</span></div>`)
    .join("");

  const html = `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${escapeHtml(filename)}</title>
        <style>
          * { box-sizing: border-box; }
          html, body { margin: 0; padding: 0; }
          body {
            font-family: "Inter", "Segoe UI", Arial, sans-serif;
            background: ${p.page};
            color: ${p.ink};
            font-size: 12px;
            line-height: 1.5;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .sheet { padding: 28px 32px 24px; background: ${p.page}; color: ${p.ink}; }
          .brand {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 24px;
            padding: 20px 24px;
            border-radius: 12px;
            background: linear-gradient(135deg, #073b2b 0%, #086444 60%, #0a8a5a 100%);
            color: #ffffff;
          }
          .brand-kicker {
            margin: 7px 0 0;
            font-size: 10px;
            font-weight: 700;
            letter-spacing: 0.14em;
            text-transform: uppercase;
            color: #bfe9d8;
            white-space: nowrap;
          }
          .brand-title { margin: 0; font-size: 21px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.2; color: #ffffff; }
          .brand-sub { margin: 4px 0 0; font-size: 11px; color: #d7f0e6; }
          .brand-mark { display: none; }
          .meta { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 16px 0; }
          .meta div { background: #f6faf8; padding: 10px 12px; border-radius: 8px; }
          .meta strong {
            display: block;
            font-size: 9px;
            font-weight: 700;
            letter-spacing: 0.06em;
            text-transform: uppercase;
            color: #6a7f76;
            margin-bottom: 4px;
          }
          .meta span { font-size: 12px; font-weight: 700; color: #14211d; font-variant-numeric: tabular-nums; }
          .metrics { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin: 14px 0 18px; }
          .metric {
            padding: 10px 8px 12px;
            text-align: center;
            border-bottom: 1px solid #e2ebe7;
          }
          .metric strong { display: block; font-size: 18px; color: #0b6b4f; font-variant-numeric: tabular-nums; }
          .metric span { font-size: 10px; color: #6a7f76; font-weight: 600; }
          .table-shell { border: 1px solid #e2ebe7; border-radius: 12px; overflow: hidden; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; background: ${p.surface}; color: ${p.ink}; }
          thead { display: table-header-group; }
          thead th {
            background: #0b6b4f;
            color: #ffffff;
            font-weight: 700;
            text-align: left;
            padding: 9px 11px;
            font-size: 10px;
            letter-spacing: 0.08em;
            text-transform: uppercase;
          }
          tbody td { padding: 8px 11px; border-top: 1px solid #eef3f1; vertical-align: top; }
          tbody tr:nth-child(even) { background: #f7fbf9; }
          td.num, th.num { text-align: right; }
          tfoot tr.total td {
            font-weight: 700;
            background: #e6f0ec;
            border-top: 2px solid #0b6b4f;
            padding: 9px 11px;
          }
          .footer {
            margin-top: 18px;
            display: flex;
            justify-content: space-between;
            font-size: 9px;
            color: #9aa8a2;
            border-top: 1px solid #eef3f1;
            padding-top: 8px;
          }
          ${PRINT_BUTTON_CSS}
          @page { size: A4 landscape; margin: 12mm; }
        </style>
      </head>
      <body>
        <div class="sheet">
          <div class="brand">
            <div>
              <h1 class="brand-title">${escapeHtml(meta.title)}</h1>
              <p class="brand-sub">${escapeHtml(meta.groupLabel)} · ${escapeHtml(meta.rangeLabel)}</p>
            </div>
            <p class="brand-kicker">Attendance System</p>
          </div>
          <div class="meta">
            <div><strong>Group by</strong><span>${escapeHtml(meta.groupLabel)}</span></div>
            <div><strong>Range</strong><span>${escapeHtml(meta.rangeLabel)}</span></div>
            <div><strong>Users</strong><span>${escapeHtml(meta.usersLabel)}</span></div>
            <div><strong>Generated</strong><span>${escapeHtml(meta.generatedAt)}</span></div>
          </div>
          <div class="metrics">${summary}</div>
          <div class="table-shell">
            <table>
              <thead><tr>${headers.map((header, index) => `<th class="${index >= 3 ? "num" : ""}">${escapeHtml(header)}</th>`).join("")}</tr></thead>
              <tbody>${bodyRows}</tbody>
              <tfoot>${footRow}</tfoot>
            </table>
          </div>
          <div class="footer">
            <span>Generated by Attendance System</span>
            <span>${escapeHtml(new Date().toLocaleString("en-GB"))}</span>
          </div>
        </div>
        ${PRINT_PAGE_SCRIPT}
      </body>
    </html>`;

  exportPdf(html, filename);
}
