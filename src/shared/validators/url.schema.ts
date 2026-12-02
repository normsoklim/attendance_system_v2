// src/shared/validators/url.schema.ts
//
// Validation for URL / query parameters and redirect destinations.
// This is the first line of defence for Reflected XSS: every query value is
// bounded and allow-listed, and redirect targets are restricted to internal
// paths so an attacker cannot bounce a user to an external site.
import { z } from "zod";

// A search box value (`?search=...`).
export const searchParamSchema = z
  .string()
  .trim()
  .max(100, "Search must be at most 100 characters.")
  .default("");

// Positive integer query param (page, etc.).
export const pageParamSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(1_000_000)
  .default(1);

// 1–100 limit query param.
export const limitParamSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(100)
  .default(20);

// Generic allowed-values query param factory.
export const enumParamSchema = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .optional()
    .transform((v) => v ?? undefined)
    .pipe(z.enum(values).optional());

// Allowed sort columns — only these may be used to order a query.
export const staffSortSchema = z
  .string()
  .optional()
  .transform((v) => v ?? undefined)
  .pipe(z.enum(["name", "department", "startDate", "endDate"]).optional());

// Predefined error codes surfaced on the login page. Map these to fixed
// messages; never render the raw query value.
export const loginErrorCodeSchema = z
  .string()
  .optional()
  .transform((v) => v ?? undefined)
  .pipe(
    z
      .enum(["invalid_credentials", "session_expired", "unauthorized", "email_not_verified"])
      .optional()
  );

// Internal-only redirect target. Rejects absolute / protocol-relative URLs.
// Accepts a path like "/dashboard/staff" optionally with a query string.
export const internalRedirectSchema = z
  .string()
  .trim()
  .max(512)
  .default("/dashboard")
  .refine(
    (value) => {
      if (!value.startsWith("/")) return false;
      // Block protocol-relative "//evil.com" and backslash tricks.
      if (value.startsWith("//") || value.startsWith("/\\")) return false;
      // Block embedded control chars / whitespace used to smuggle schemes.
      if (/[\u0000-\u001f\u007f]/.test(value)) return false;
      return true;
    },
    { message: "Redirect target must be an internal path." }
  );

// The `callbackUrl` query param specifically.
export const callbackUrlSchema = internalRedirectSchema;

// Generic safe query value (bounded, trimmed) for arbitrary params.
export const safeQueryValueSchema = z
  .string()
  .trim()
  .max(255)
  .optional()
  .transform((v) => v ?? undefined);

export type InternalRedirect = z.infer<typeof internalRedirectSchema>;