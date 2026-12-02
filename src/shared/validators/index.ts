// src/shared/validators/index.ts
// Shared validation functions used across frontend and backend
import { REGEX, ERROR_MESSAGES } from "@/shared/constants";

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Validation Result Type
// └─────────────────────────────────────────────────────────────────────────────

export type ValidationResult = {
  valid: boolean;
  error: string | null;
};

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Phone Validation (Cambodian format)
// └─────────────────────────────────────────────────────────────────────────────

export function cleanPhone(phone: string): string {
  return phone.replace(/\s/g, "");
}

export function validatePhone(phone: string): ValidationResult {
  const cleaned = cleanPhone(phone);
  if (!cleaned) {
    return { valid: false, error: ERROR_MESSAGES.required("Phone number") };
  }
  if (!REGEX.PHONE.test(cleaned)) {
    return { valid: false, error: ERROR_MESSAGES.invalidPhone };
  }
  return { valid: true, error: null };
}

export function validateFullName(fullName: string): ValidationResult {
  const trimmed = fullName.trim();
  if (!trimmed) {
    return { valid: false, error: ERROR_MESSAGES.required("Full name") };
  }
  if (trimmed.length < 2) {
    return { valid: false, error: ERROR_MESSAGES.minLength("Full name", 2) };
  }
  if (!REGEX.FULL_NAME.test(trimmed)) {
    return { valid: false, error: ERROR_MESSAGES.invalidName };
  }
  return { valid: true, error: null };
}

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Password Validation
// └─────────────────────────────────────────────────────────────────────────────

export function validatePassword(password: string): ValidationResult {
  if (!password) {
    return { valid: false, error: ERROR_MESSAGES.required("Password") };
  }
  if (!REGEX.STRONG_PASSWORD.test(password)) {
    return { valid: false, error: ERROR_MESSAGES.invalidPassword };
  }
  return { valid: true, error: null };
}

export function validateConfirmPassword(
  password: string,
  confirmPassword: string
): ValidationResult {
  if (!confirmPassword.trim()) {
    return { valid: false, error: "Please confirm your password." };
  }
  if (password !== confirmPassword) {
    return { valid: false, error: ERROR_MESSAGES.passwordMismatch };
  }
  return { valid: true, error: null };
}

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Email Validation
// └─────────────────────────────────────────────────────────────────────────────

export function validateEmail(email: string): ValidationResult {
  const trimmed = email.trim();
  if (!trimmed) {
    return { valid: false, error: ERROR_MESSAGES.required("Email") };
  }
  if (!REGEX.EMAIL.test(trimmed)) {
    return { valid: false, error: ERROR_MESSAGES.invalidEmail };
  }
  return { valid: true, error: null };
}

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Required Field Validation
// └─────────────────────────────────────────────────────────────────────────────

export function validateRequired(value: string, fieldName: string): ValidationResult {
  if (!value || !value.trim()) {
    return { valid: false, error: ERROR_MESSAGES.required(fieldName) };
  }
  return { valid: true, error: null };
}

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Min Length Validation
// └─────────────────────────────────────────────────────────────────────────────

export function validateMinLength(
  value: string,
  fieldName: string,
  min: number
): ValidationResult {
  const trimmed = value.trim();
  if (trimmed.length < min) {
    return { valid: false, error: ERROR_MESSAGES.minLength(fieldName, min) };
  }
  return { valid: true, error: null };
}

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Max Length Validation
// └─────────────────────────────────────────────────────────────────────────────

export function validateMaxLength(
  value: string,
  fieldName: string,
  max: number
): ValidationResult {
  if (value.length > max) {
    return { valid: false, error: ERROR_MESSAGES.maxLength(fieldName, max) };
  }
  return { valid: true, error: null };
}

// ┌─────────────────────────────────────────────────────────────────────────────
// │ UUID Validation
// └─────────────────────────────────────────────────────────────────────────────

export function validateUuid(id: string, fieldName: string = "ID"): ValidationResult {
  if (!REGEX.UUID.test(id)) {
    return { valid: false, error: ERROR_MESSAGES.invalidUuid };
  }
  return { valid: true, error: null };
}

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Aggregate Validation (collect multiple field errors)
// └─────────────────────────────────────────────────────────────────────────────

export type FieldErrors = Record<string, string>;

export function validateFields(
  validations: Array<{ field: string; result: ValidationResult }>
): { hasErrors: boolean; errors: FieldErrors } {
  const errors: FieldErrors = {};
  for (const { field, result } of validations) {
    if (!result.valid && result.error) {
      errors[field] = result.error;
    }
  }
  return { hasErrors: Object.keys(errors).length > 0, errors };
}

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Zod schemas & validation helpers (Phase 2 — centralized validation)
// └─────────────────────────────────────────────────────────────────────────────
// Re-export everything so callers can keep importing from "@/shared/validators".
export * from "./common.schema";
export * from "./auth.schema";
export * from "./staff.schema";
export * from "./attendance.schema";
export * from "./report.schema";
export * from "./profile.schema";
export * from "./url.schema";
export * from "./validate";
