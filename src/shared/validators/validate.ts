// src/shared/validators/validate.ts
//
// Helpers that turn a Zod schema into a standardized API response and give
// callers a typed, non-throwing way to validate request bodies / query params.
//
// Success: { success: true, data }
// Failure: { success: false, message: "Validation failed", errors: [{ field, message }] }
//
// Raw exception / database / stack-trace details are never returned.
import type { z } from "zod";

export type ValidationFieldError = {
  field: string;
  message: string;
};

export type ValidationFailure = {
  success: false;
  message: string;
  errors: ValidationFieldError[];
};

export type ValidationSuccess<T> = {
  success: true;
  data: T;
};

export type ValidationOutcome<T> = ValidationSuccess<T> | ValidationFailure;

/**
 * Validate `input` against `schema`. Returns a discriminated result instead of
 * throwing, so route handlers can branch without try/catch.
 */
export function validate<TSchema extends z.ZodType>(
  schema: TSchema,
  input: unknown
): ValidationOutcome<z.infer<TSchema>> {
  const result = schema.safeParse(input);
  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors: ValidationFieldError[] = result.error.issues.map((issue) => ({
    field: issue.path.join(".") || "_root",
    message: issue.message,
  }));

  return {
    success: false,
    message: "Validation failed",
    errors,
  };
}

/**
 * Build a standardized JSON error response from a failed validation.
 * Returns a `Response` with status 400 (or a custom status).
 */
export function validationErrorResponse(
  failure: ValidationFailure,
  status = 400
): Response {
  return Response.json(
    { success: false, message: failure.message, errors: failure.errors },
    { status }
  );
}

export type ValidateOrRespondResult<T> =
  | { kind: "ok"; data: T }
  | { kind: "error"; response: Response };

/**
 * Convenience: validate `input` and, on failure, return a ready-to-return
 * `Response`. On success the caller continues with the parsed data.
 *
 * Branch with `result.kind === "ok"` (a string discriminant narrows reliably).
 */
export function validateOrRespond<TSchema extends z.ZodType>(
  schema: TSchema,
  input: unknown,
  status = 400
): ValidateOrRespondResult<z.infer<TSchema>> {
  const result = schema.safeParse(input);
  if (result.success) {
    return { kind: "ok", data: result.data };
  }
  const errors: ValidationFieldError[] = result.error.issues.map((issue) => ({
    field: issue.path.join(".") || "_root",
    message: issue.message,
  }));
  const failure: ValidationFailure = {
    success: false,
    message: "Validation failed",
    errors,
  };
  return { kind: "error", response: validationErrorResponse(failure, status) };
}

/**
 * Parse a `URLSearchParams` / query object into a plain object suitable for
 * Zod coercion schemas. Multi-value keys collapse to their first value.
 */
export function queryToObject(
  params: URLSearchParams | Record<string, string | string[] | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  if (params instanceof URLSearchParams) {
    params.forEach((value, key) => {
      if (!(key in out)) out[key] = value;
    });
    return out;
  }
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      if (value.length > 0) out[key] = value[0];
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}