// src/features/attendance-history/utils/xlsx.ts
// Minimal, dependency-free writer for real .xlsx files (Office Open XML).
//
// Why this exists: the previous exports wrote uncompressed HTML / SpreadsheetML
// XML into a ".xls" blob. For large ranges (e.g. yearly × all staff) that file
// is tens of megabytes of verbose markup, and the legacy .xls format caps a
// sheet at 65,536 rows — Excel then refuses to open it ("file too large" /
// corrupt). A real .xlsx is a ZIP of XML parts, so it compresses ~10x, allows
// 1,048,576 rows per sheet, and opens instantly. Repeated strings (names,
// departments, periods) are stored once in sharedStrings.xml, which shrinks
// large reports further. No external dependency is added to the bundle.

export type XlsxCellValue = string | number;

export type XlsxCellSpec = {
  value: XlsxCellValue;
  /** Index into the cellXfs table in styles.xml (see XS below). */
  style?: number;
  /** Number of extra columns this cell spans (mergeAcross). */
  mergeAcross?: number;
};

export type XlsxRowSpec = XlsxCellSpec[];

export type XlsxSheetSpec = {
  name: string;
  rows: XlsxRowSpec[];
  /** Column widths in Excel character units. */
  columnWidths?: number[];
  /** Repeat these first N rows as print titles on every printed page. */
  printTitleRows?: number;
};

/** Style indexes — must match the cellXfs order built in STYLES_XML. */
export const XS = {
  default: 0,
  banner: 1,
  title: 2,
  subtitle: 3,
  metaLabel: 4,
  metaValue: 5,
  header: 6,
  text: 7,
  textAlt: 8,
  num: 9,
  numAlt: 10,
  totalLabel: 11,
  totalNum: 12,
  spacer: 13,
} as const;

/** Excel's hard limit is 1,048,576 rows per sheet; stay safely below it. */
export const XLSX_MAX_ROWS_PER_SHEET = 1_000_000;

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const XML_DECL =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Strip characters that are illegal in XML 1.0, then escape the rest. */
function escapeXml(value: string | number): string {
  return String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&" + "amp;")
    .replace(/</g, "&" + "lt;")
    .replace(/>/g, "&" + "gt;")
    .replace(/"/g, "&" + "quot;")
    .replace(/'/g, "&" + "apos;");
}

function colLetter(index: number): string {
  let n = index + 1;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** Excel sheet names: max 31 chars, none of [ ] : * ? / \ — and unique. */
function sanitizeSheetName(raw: string, taken: Set<string>): string {
  const base =
    raw.replace(/[\[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) ||
    "Report";
  let name = base;
  let counter = 2;
  while (taken.has(name.toLowerCase())) {
    const suffix = ` (${counter++})`;
    name = base.slice(0, 31 - suffix.length) + suffix;
  }
  taken.add(name.toLowerCase());
  return name;
}

export function toXlsxFilename(filename: string): string {
  if (/\.xlsx$/i.test(filename)) return filename;
  if (/\.xls$/i.test(filename)) return filename.replace(/\.xls$/i, ".xlsx");
  return `${filename}.xlsx`;
}

/** Trigger a browser download for a blob. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // Revoking immediately can abort large downloads (notably in Firefox), so
  // give the browser a few seconds to hand the blob to the download manager.
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ------------------------------------------------------------------ */
/* ZIP container (store, or deflate-raw via CompressionStream)         */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  const CompressionStreamCtor = (
    globalThis as { CompressionStream?: typeof CompressionStream }
  ).CompressionStream;
  if (!CompressionStreamCtor) return null;
  try {
    const buffer = data.buffer.slice(
      data.byteOffset,
      data.byteOffset + data.byteLength
    ) as ArrayBuffer;
    const stream = new Blob([buffer])
      .stream()
      .pipeThrough(new CompressionStreamCtor("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null; // fall back to stored (uncompressed) entries
  }
}

type ZipEntry = { name: string; data: Uint8Array };

async function zipFiles(entries: ZipEntry[]): Promise<Blob> {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    // Only deflate payloads worth compressing; tiny parts are stored.
    const compressed = entry.data.length > 64 ? await deflateRaw(entry.data) : null;
    const method = compressed ? 8 : 0;
    const payload = compressed ?? entry.data;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // local file header signature
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // UTF-8 filename flag
    local.setUint16(8, method, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, payload.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, nameBytes.length, true);
    const localBytes = new Uint8Array(local.buffer);
    chunks.push(localBytes, nameBytes, payload);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); // central directory signature
    cen.setUint16(4, 20, true); // version made by
    cen.setUint16(6, 20, true); // version needed
    cen.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cen.setUint16(10, method, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, payload.length, true);
    cen.setUint32(24, entry.data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true); // local header offset
    central.push(new Uint8Array(cen.buffer), nameBytes);

    offset += localBytes.length + nameBytes.length + payload.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); // end of central directory
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  return new Blob(
    [...chunks, ...central, new Uint8Array(end.buffer)] as BlobPart[],
    { type: XLSX_MIME }
  );
}

/* ------------------------------------------------------------------ */
/* OOXML parts                                                         */
/* ------------------------------------------------------------------ */

// Fonts: 0 default, 1 banner, 2 title, 3 subtitle, 4 meta label,
//        5 meta value, 6 header, 7 body, 8 numeric/total, 9 total label, 10 spacer
// Fills: 0 none, 1 gray125 (required), 2 banner, 3 title, 4 meta, 5 header, 6 alt row, 7 total
// Borders: 0 none, 1 body bottom, 2 header bottom
// cellXfs order must match XS above.
const STYLES_XML =
  XML_DECL +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts count="11">` +
  `<font><sz val="10"/><name val="Arial"/><color rgb="FF14211D"/></font>` +
  `<font><b/><sz val="9"/><name val="Arial"/><color rgb="FFBFE9D8"/></font>` +
  `<font><b/><sz val="18"/><name val="Arial"/><color rgb="FFFFFFFF"/></font>` +
  `<font><sz val="10"/><name val="Arial"/><color rgb="FFD7F0E6"/></font>` +
  `<font><sz val="9"/><name val="Arial"/><color rgb="FF607069"/></font>` +
  `<font><b/><sz val="10"/><name val="Arial"/><color rgb="FF14211D"/></font>` +
  `<font><b/><sz val="10"/><name val="Arial"/><color rgb="FFFFFFFF"/></font>` +
  `<font><sz val="10"/><name val="Arial"/><color rgb="FF14211D"/></font>` +
  `<font><b/><sz val="10"/><name val="Arial"/><color rgb="FF0B6B4F"/></font>` +
  `<font><b/><sz val="10"/><name val="Arial"/><color rgb="FF14211D"/></font>` +
  `<font><sz val="4"/><name val="Arial"/></font>` +
  `</fonts>` +
  `<fills count="8">` +
  `<fill><patternFill patternType="none"/></fill>` +
  `<fill><patternFill patternType="gray125"/></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FF073B2B"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FF086444"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFF6FAF8"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FF0B6B4F"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFF7FBF9"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFE6F0EC"/><bgColor indexed="64"/></patternFill></fill>` +
  `</fills>` +
  `<borders count="3">` +
  `<border><left/><right/><top/><bottom/><diagonal/></border>` +
  `<border><left/><right/><top/><bottom style="thin"><color rgb="FFEEF3F1"/></bottom><diagonal/></border>` +
  `<border><left/><right/><top/><bottom style="thin"><color rgb="FF073B2B"/></bottom><diagonal/></border>` +
  `</borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="14">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
  `<xf numFmtId="0" fontId="5" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
  `<xf numFmtId="0" fontId="6" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
  `<xf numFmtId="0" fontId="7" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="7" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="8" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="8" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="9" fillId="7" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="8" fillId="7" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment horizontal="center" vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="10" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

function buildSharedStrings(sheets: XlsxSheetSpec[]): {
  xml: string;
  indexByValue: Map<string, number>;
} {
  const indexByValue = new Map<string, number>();
  const unique: string[] = [];
  let total = 0;
  for (const sheet of sheets) {
    for (const row of sheet.rows) {
      for (const cell of row) {
        if (typeof cell.value === "string" && cell.value !== "") {
          total++;
          if (!indexByValue.has(cell.value)) {
            indexByValue.set(cell.value, unique.length);
            unique.push(cell.value);
          }
        }
      }
    }
  }
  const parts: string[] = [
    XML_DECL,
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${total}" uniqueCount="${unique.length}">`,
  ];
  for (const value of unique) {
    const preserve = /^\s|\s$/.test(value) ? ' xml:space="preserve"' : "";
    parts.push(`<si><t${preserve}>${escapeXml(value)}</t></si>`);
  }
  parts.push("</sst>");
  return { xml: parts.join(""), indexByValue };
}

function buildSheetXml(
  sheet: XlsxSheetSpec,
  sharedIndexByValue: Map<string, number>
): string {
  const merges: string[] = [];
  const rowParts: string[] = [];
  let maxCol = 0;

  sheet.rows.forEach((row, rowIndex) => {
    const rowNumber = rowIndex + 1;
    const cellParts: string[] = [];
    let col = 0;
    for (const cell of row) {
      const ref = `${colLetter(col)}${rowNumber}`;
      const styleAttr = cell.style ? ` s="${cell.style}"` : "";
      const numeric =
        typeof cell.value === "number" && Number.isFinite(cell.value);
      if (numeric) {
        cellParts.push(`<c r="${ref}"${styleAttr}><v>${cell.value}</v></c>`);
      } else if (typeof cell.value === "string" && cell.value !== "") {
        const sharedIndex = sharedIndexByValue.get(cell.value);
        if (sharedIndex !== undefined) {
          cellParts.push(
            `<c r="${ref}"${styleAttr} t="s"><v>${sharedIndex}</v></c>`
          );
        }
      } else if (cell.style) {
        // Styled empty cell (spacers, totals background, …).
        cellParts.push(`<c r="${ref}"${styleAttr}/>`);
      }
      if (cell.mergeAcross) {
        merges.push(
          `${ref}:${colLetter(col + cell.mergeAcross)}${rowNumber}`
        );
        col += cell.mergeAcross + 1;
      } else {
        col += 1;
      }
      if (col > maxCol) maxCol = col;
    }
    rowParts.push(`<row r="${rowNumber}">${cellParts.join("")}</row>`);
  });

  const colsXml = sheet.columnWidths?.length
    ? `<cols>${sheet.columnWidths
        .map(
          (width, i) =>
            `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`
        )
        .join("")}</cols>`
    : "";

  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges
        .map((ref) => `<mergeCell ref="${ref}"/>`)
        .join("")}</mergeCells>`
    : "";

  return (
    XML_DECL +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="A1:${colLetter(Math.max(maxCol - 1, 0))}${sheet.rows.length}"/>` +
    `<sheetViews><sheetView workbookViewId="0"><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    colsXml +
    `<sheetData>${rowParts.join("")}</sheetData>` +
    mergeXml +
    `<pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.3" footer="0.3"/>` +
    `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    `</worksheet>`
  );
}

/**
 * Build a real .xlsx workbook from styled sheet specs and return it as a
 * compressed Blob ready to download. Sheet names are sanitised/deduplicated.
 */
export async function buildXlsxBlob(sheets: XlsxSheetSpec[]): Promise<Blob> {
  const taken = new Set<string>();
  const namedSheets = sheets.map((sheet) => ({
    ...sheet,
    name: sanitizeSheetName(sheet.name, taken),
  }));

  const shared = buildSharedStrings(namedSheets);
  const encoder = new TextEncoder();
  const encode = (xml: string) => encoder.encode(xml);

  const sheetTags = namedSheets
    .map(
      (sheet, i) =>
        `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
    )
    .join("");

  const printTitleTags = namedSheets
    .map((sheet, i) =>
      sheet.printTitleRows
        ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${sheet.name.replace(/'/g, "''")}'!$1:$${sheet.printTitleRows}</definedName>`
        : ""
    )
    .join("");

  const workbookXml =
    XML_DECL +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${sheetTags}</sheets>` +
    (printTitleTags ? `<definedNames>${printTitleTags}</definedNames>` : "") +
    `</workbook>`;

  const stylesRelId = namedSheets.length + 1;
  const sharedStringsRelId = namedSheets.length + 2;
  const workbookRelsXml =
    XML_DECL +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    namedSheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join("") +
    `<Relationship Id="rId${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${sharedStringsRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    `</Relationships>`;

  const contentTypesXml =
    XML_DECL +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    namedSheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join("") +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
    `</Types>`;

  const rootRelsXml =
    XML_DECL +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: encode(contentTypesXml) },
    { name: "_rels/.rels", data: encode(rootRelsXml) },
    { name: "xl/workbook.xml", data: encode(workbookXml) },
    { name: "xl/_rels/workbook.xml.rels", data: encode(workbookRelsXml) },
    { name: "xl/styles.xml", data: encode(STYLES_XML) },
    { name: "xl/sharedStrings.xml", data: encode(shared.xml) },
    ...namedSheets.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: encode(buildSheetXml(sheet, shared.indexByValue)),
    })),
  ];

  return zipFiles(entries);
}
