// src/shared/security/safe-url.ts
//
// Output-rendering helpers that make user-controlled URLs safe to render in
// the browser (Phase 3 — safe output rendering). These do not replace input
// validation; they are the last check before a value is written to an
// `href` / `src` / iframe or opened in a new window.

/** Protocols considered safe for links / images rendered in the app. */
const SAFE_HTTP_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * True when `value` is a well-formed http(s) URL. Rejects `javascript:`,
 * `data:`, `vbscript:`, protocol-relative `//host`, and malformed input.
 */
export function isSafeHttpUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  // Reject protocol-relative URLs ("//evil.com") which inherit the page scheme.
  if (trimmed.startsWith("//")) return false;
  try {
    const url = new URL(trimmed);
    return SAFE_HTTP_PROTOCOLS.has(url.protocol);
  } catch {
    return false;
  }
}

/**
 * Return a safe http(s) URL string, or `null` when the value is not safe.
 * Use this to gate rendering: `{safe && <a href={safe}>…</a>}`.
 */
export function toSafeHttpUrl(
  value: string | null | undefined
): string | null {
  if (!isSafeHttpUrl(value)) return null;
  return (value as string).trim();
}

/** Schemes allowed for app-generated deep links (e.g. Telegram). */
const SAFE_DEEP_LINK_PROTOCOLS = new Set(["https:", "tg:"]);

/**
 * True for app-controlled deep links such as `https://t.me/...` or `tg://...`.
 * Still rejects `javascript:` / `data:` and malformed values.
 */
export function isSafeDeepLink(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("//")) return false;
  try {
    const url = new URL(trimmed);
    return SAFE_DEEP_LINK_PROTOCOLS.has(url.protocol);
  } catch {
    return false;
  }
}

// Numeric character references built via concatenation so the source file never
// contains literal HTML entity strings (which some tooling may decode).
const AMP = String.fromCharCode(38); // &
const QUOT = AMP + "quot;"; // """
const LT = AMP + "lt;"; // "<"
const GT = AMP + "gt;"; // ">"
const APOS = AMP + "#39;"; // "'"

/**
 * Escape a value for safe interpolation inside an HTML attribute (double-quoted
 * context). Use when building an HTML string that will be injected via
 * `dangerouslySetInnerHTML` or `document.write`.
 */
export function escapeAttribute(value: string | number): string {
  return String(value)
    .replace(/&/g, AMP + "amp;")
    .replace(/"/g, QUOT)
    .replace(/</g, LT)
    .replace(/>/g, GT)
    .replace(/'/g, APOS);
}

/**
 * Escape a value for safe HTML text content. Use when building an HTML string
 * that will be injected via `dangerouslySetInnerHTML` or `document.write`.
 */
export function escapeHtmlText(value: string | number): string {
  return String(value)
    .replace(/&/g, AMP + "amp;")
    .replace(/</g, LT)
    .replace(/>/g, GT)
    .replace(/"/g, QUOT)
    .replace(/'/g, APOS);
}