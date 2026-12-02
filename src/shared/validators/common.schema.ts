// src/shared/validators/common.schema.ts
//
// Reusable Zod building blocks shared by every feature schema.
// These validate type / length / format only. They do NOT sanitize HTML
// or make arbitrary HTML safe — output encoding is handled in Phase 3.
import { z } from "zod";

// ── Primitive text rules ──────────────────────────────────────────────────────

/** Non-empty, trimmed free text (single line). */
export const safeTextSchema = z
  .string()
  .trim()
  .min(1, "This field is required.")
  .max(255, "Must be at most 255 characters.");

/** Optional trimmed text, max 255. */
export const optionalTextSchema = z
  .string()
  .trim()
  .max(255, "Must be at most 255 characters.")
  .optional();

/** Multi-line free text (reasons, comments, descriptions). */
export const multilineTextSchema = z
  .string()
  .trim()
  .min(1, "This field is required.")
  .max(2000, "Must be at most 2000 characters.");

/** Search box value — bounded length, never rendered as HTML. */
export const searchSchema = z
  .string()
  .trim()
  .max(100, "Search must be at most 100 characters.");

// ── Identifiers ───────────────────────────────────────────────────────────────

/** UUID v4-style identifier (Prisma default id format). */
export const idSchema = z
  .string()
  .uuid("Invalid identifier format.");

/** Identifier that may be empty (optional id query param). */
export const optionalIdSchema = z
  .string()
  .trim()
  .max(64)
  .optional();

// ── Email / phone ─────────────────────────────────────────────────────────────

export const emailSchema = z
  .string()
  .trim()
  .min(1, "Email is required.")
  .email("Invalid email address.")
  .max(254);

export const optionalEmailSchema = z
  .string()
  .trim()
  .email("Invalid email address.")
  .max(254)
  .optional()
  .or(z.literal(""));

// Cambodian phone: 09X XXX XXX or +855 9X XXX XXX (spaces allowed, stripped).
export const phoneSchema = z
  .string()
  .trim()
  .max(20)
  .transform((v) => v.replace(/\s/g, ""))
  .pipe(
    z
      .string()
      .regex(/^(\+855|0)[1-9]\d{7,8}$/, "Invalid phone number format.")
  );

// ── Password ──────────────────────────────────────────────────────────────────

// 8+ chars, upper, lower, digit, special. Mirrors STRONG_PASSWORD_REGEX.
export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters.")
  .max(128)
  .regex(
    /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+=\-[\]{};':"\\|,.<>/?]).{8,}$/,
    "Password is not strong enough."
  );

// ── Dates ─────────────────────────────────────────────────────────────────────

/** ISO calendar date `YYYY-MM-DD`. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date (expected YYYY-MM-DD).");

/** ISO date-time string. */
export const isoDateTimeSchema = z.string().datetime({ offset: true });

// ── Pagination ────────────────────────────────────────────────────────────────

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// ── Enumerations reused across features ───────────────────────────────────────

export const userRoleSchema = z.enum([
  "not_yet_role",
  "staff",
  "intern",
  "hr",
  "boss",
  "admin",
  "super_admin",
]);

// Self-registration may only choose these two roles. Everything else is
// assigned by an administrator. Never trust a client-supplied role beyond this.
export const selfRegistrationRoleSchema = z.enum(["staff", "intern"]);

// Predefined auth error codes — map to fixed messages, never echo raw input.
export const authErrorCodeSchema = z.enum([
  "invalid_credentials",
  "session_expired",
  "unauthorized",
  "email_not_verified",
]);

export type Pagination = z.infer<typeof paginationSchema>;