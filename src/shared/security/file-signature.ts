// src/shared/security/file-signature.ts
//
// Content-based file validation (Phase 6 — secure file uploads).
// Never trust the browser-supplied filename or MIME type: verify the actual
// magic bytes and enforce an allow-list of formats and a maximum size.
//
// This module is environment-agnostic (no Node Buffer) so it can run in the
// Edge runtime too; callers pass a Uint8Array / ArrayBuffer.

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export type DetectedType = { ext: string; mime: string };

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const GIF = [0x47, 0x49, 0x46, 0x38]; // GIF8
const RIFF = [0x52, 0x49, 0x46, 0x46]; // RIFF....WEBP
const PDF = [0x25, 0x50, 0x44, 0x46]; // %PDF
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // legacy Office
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // PK.. (docx/xlsx/pptx)

function hasPrefix(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.length < prefix.length) return false;
  return prefix.every((b, i) => bytes[i] === b);
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end && i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/**
 * Detect a supported image type from its magic bytes.
 * Returns null when the content is not a recognised JPG/PNG/WebP/GIF image.
 */
export function detectImageType(input: Uint8Array | ArrayBuffer): DetectedType | null {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (hasPrefix(bytes, JPEG)) return { ext: "jpg", mime: "image/jpeg" };
  if (hasPrefix(bytes, PNG)) return { ext: "png", mime: "image/png" };
  if (hasPrefix(bytes, GIF)) return { ext: "gif", mime: "image/gif" };
  if (hasPrefix(bytes, RIFF) && ascii(bytes, 8, 12) === "WEBP") {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
}

/**
 * Detect a supported document type (PDF or Office) from its magic bytes.
 * Returns null when the content is not a recognised PDF/DOC/DOCX/XLS/XLSX/PPT/PPTX.
 */
export function detectDocumentType(input: Uint8Array | ArrayBuffer): DetectedType | null {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (hasPrefix(bytes, PDF) || ascii(bytes, 0, 8).includes("%PDF-")) {
    return { ext: "pdf", mime: "application/pdf" };
  }
  if (hasPrefix(bytes, OLE)) {
    // Legacy OLE compound file (doc/xls/ppt). Caller decides the exact subtype.
    return { ext: "ole", mime: "application/msoffice" };
  }
  if (hasPrefix(bytes, ZIP)) {
    // Office Open XML (docx/xlsx/pptx). Caller decides the exact subtype.
    return { ext: "ooxml", mime: "application/vnd.openxmlformats-officedocument" };
  }
  return null;
}

export type FileCheckResult =
  | { status: "ok"; ext: string; mime: string }
  | { status: "error"; reason: string };

/**
 * Validate an uploaded image file by size + magic bytes.
 * `sizeBytes` is the declared size; the signature is checked against `bytes`.
 */
export function checkImageUpload(
  bytes: Uint8Array | ArrayBuffer,
  sizeBytes: number
): FileCheckResult {
  if (sizeBytes <= 0) return { status: "error", reason: "The file is empty." };
  if (sizeBytes > MAX_IMAGE_BYTES) {
    return { status: "error", reason: "Image is larger than the 5MB limit." };
  }
  const detected = detectImageType(bytes);
  if (!detected) {
    return { status: "error", reason: "Only JPG, PNG, WebP or GIF images are allowed." };
  }
  return { status: "ok", ext: detected.ext, mime: detected.mime };
}

/**
 * Validate an uploaded supporting document (PDF / Office) by size + magic bytes.
 */
export function checkDocumentUpload(
  bytes: Uint8Array | ArrayBuffer,
  sizeBytes: number
): FileCheckResult {
  if (sizeBytes <= 0) return { status: "error", reason: "The file is empty." };
  if (sizeBytes > MAX_DOCUMENT_BYTES) {
    return { status: "error", reason: "Document is larger than the 10MB limit." };
  }
  const detected = detectDocumentType(bytes);
  if (!detected) {
    return { status: "error", reason: "Only PDF, Word or Excel documents are allowed." };
  }
  return { status: "ok", ext: detected.ext, mime: detected.mime };
}

/**
 * Validate an uploaded supporting document that may be either an image
 * (JPG/PNG/WebP/GIF) or a document (PDF/Office). Used for attachments such as
 * hospital certificates where a photo of the paper is just as valid as a scan.
 * Enforces the 5MB limit shared with the client-side upload form.
 */
export function checkSupportingDocumentUpload(
  bytes: Uint8Array | ArrayBuffer,
  sizeBytes: number
): FileCheckResult {
  if (sizeBytes <= 0) return { status: "error", reason: "The file is empty." };
  if (sizeBytes > MAX_IMAGE_BYTES) {
    return { status: "error", reason: "File is larger than the 5MB limit." };
  }
  const image = detectImageType(bytes);
  if (image) return { status: "ok", ext: image.ext, mime: image.mime };
  const document = detectDocumentType(bytes);
  if (document) return { status: "ok", ext: document.ext, mime: document.mime };
  return {
    status: "error",
    reason: "Only JPG, PNG, WebP, GIF, PDF, Word or Excel files are allowed.",
  };
}
