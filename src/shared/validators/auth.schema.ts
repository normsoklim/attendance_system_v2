// src/shared/validators/auth.schema.ts
//
// Validation for authentication endpoints (login, registration, password
// reset, email/OTP verification). Authentication results supplied by the
// browser are never trusted here — these schemas only validate request shape.
import { z } from "zod";
import {
  emailSchema,
  optionalEmailSchema,
  passwordSchema,
  phoneSchema,
  safeTextSchema,
  selfRegistrationRoleSchema,
} from "./common.schema";

// ── Login ─────────────────────────────────────────────────────────────────────
// Login accepts either a full name or an email plus a password.
export const loginSchema = z
  .object({
    action: z.literal("login"),
    fullName: z.string().trim().max(255).optional(),
    username: z.string().trim().max(255).optional(), // backward compatibility
    email: z.string().trim().max(254).optional(),
    phone: z.string().trim().max(20).optional(),
    password: z.string().min(1, "Password is required.").max(128),
    remember: z.boolean().optional(),
    role: z.unknown().optional(), // rejected by handler; never used for login
  })
  .refine((v) => Boolean(v.fullName?.trim() || v.email?.trim()), {
    message: "Full name or email is required.",
    path: ["fullName"],
  });

// ── Registration ──────────────────────────────────────────────────────────────
export const registerSchema = z.object({
  action: z.literal("register"),
  fullName: safeTextSchema,
  // Email is optional server-side (account may be created without it), but if
  // present it must be a valid address.
  email: optionalEmailSchema,
  phone: phoneSchema,
  password: passwordSchema,
  confirmPassword: z.string().min(1, "Please confirm your password."),
  // Only "staff" | "intern" | "" (not yet role) are accepted.
  role: selfRegistrationRoleSchema.optional(),
  remember: z.boolean().optional(),
}).refine((v) => v.password === v.confirmPassword, {
  message: "Passwords do not match.",
  path: ["confirmPassword"],
});

// ── Email verification / resend ───────────────────────────────────────────────
export const verifyEmailSchema = z.object({
  action: z.literal("verify-email"),
  email: emailSchema,
  otp: z.string().trim().regex(/^\d{4,8}$/, "Invalid verification code."),
  remember: z.boolean().optional(),
});

export const resendVerificationSchema = z.object({
  action: z.literal("resend-verification"),
  email: emailSchema,
});

// ── Forgot / reset password ───────────────────────────────────────────────────
export const forgotPasswordSchema = z.object({
  action: z.literal("forgot-password"),
  email: emailSchema,
});

export const verifyOtpSchema = z.object({
  action: z.literal("verify-otp"),
  email: emailSchema,
  otp: z.string().trim().regex(/^\d{4,8}$/, "Invalid OTP code."),
});

export const resetPasswordSchema = z.object({
  action: z.literal("reset-password"),
  resetToken: z.string().trim().min(1, "Reset token is required.").max(64),
  newPassword: passwordSchema,
});

// ── OAuth / face callback query params ────────────────────────────────────────
export const oauthCallbackQuerySchema = z.object({
  code: z.string().trim().max(2048).optional(),
  state: z.string().trim().max(2048).optional(),
  error: z.string().trim().max(255).optional(),
  role: selfRegistrationRoleSchema.optional(),
});

// Discriminated union of every auth action body.
export const authActionSchema = z.discriminatedUnion("action", [
  loginSchema,
  registerSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  forgotPasswordSchema,
  verifyOtpSchema,
  resetPasswordSchema,
]);

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type AuthActionInput = z.infer<typeof authActionSchema>;