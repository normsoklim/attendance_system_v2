// src/app/api/v1/auth/route.ts

import { cookies } from "next/headers";
import { prisma } from "@/server/database/prisma";
import bcrypt from "bcryptjs";
import { Prisma, RoleName } from "@prisma/client";
import type { AppUser, EmployeeType, SessionUser, UserRole } from "@/shared/types";
import { toSessionUser, normalizeCredential } from "@/server/modules/auth/authData";
import { prismaRoleToClient } from "@/server/security/rbac";
import { loginBlockedMessage } from "@/server/modules/auth/employmentStatus";
import { SESSION_COOKIE_KEY, SESSION_TTL_SECONDS } from "@/app/lib/session";
import { ERROR_MESSAGES, SUCCESS_MESSAGES } from "@/shared/constants";
import { validatePhone, validateFullName, validateEmail, validatePassword, validateConfirmPassword, validateFields, cleanPhone } from "@/shared/validators";
import { authActionSchema, validateOrRespond } from "@/shared/validators";
import { sendOtpEmail, sendVerificationEmail } from "@/server/modules/auth/emailService";
import {
  rateLimitAsync,
  clientIpFromHeaders,
  isWithinSizeLimit,
  RATE_LIMIT_PRESETS,
  type RateLimitPreset,
} from "@/server/security/rate-limit";
import { logSecurityEvent } from "@/server/logging/security-logger";
import { sendTelegramMessage, type TelegramInlineKeyboard } from "@/server/integrations/telegram/telegram.client";

export const dynamic = "force-dynamic";

function getUserRoleName(user: { userRoles: { role: { name: RoleName } }[] } | null): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

function localSessionUser(user: AppUser): SessionUser {
  return {
    id: user.id,
    staffId: user.staffId,
    username: user.username,
    email: user.email,
    phone: user.phone,
    role: user.role,
    name: user.name,
    photoUrl: user.photoUrl,
  };
}

function isDatabaseConnectionError(error: unknown) {
  return error instanceof Error && (
    error.message.includes("Can't reach database server") ||
    // Pooled-connection (PgBouncer) prepared-statement collision, e.g.
    // Postgres 42P05: prepared statement "s0" already exists. Transient
    // pooler errors must not surface as an unhandled 500.
    error.message.includes("prepared statement") ||
    error.message.includes("42P05") ||
    error.name === "PrismaClientInitializationError"
  );
}

/**
 * Send a Telegram alert to the security chat when a new self-registered
 * account is created. The account is created with pendingApproval = true so
 * it cannot log in until an administrator approves it.
 *
 * Includes Approve / Reject inline buttons so an admin can act directly from
 * Telegram. Button taps are delivered to the Telegram webhook as
 * `reg:approve:<userId>` / `reg:reject:<userId>`.
 */
async function sendNewUserRegistrationAlert(user: {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  ipAddress: string | null;
  userAgent: string | undefined;
  role: string | null;
}): Promise<void> {
  const keyboard: TelegramInlineKeyboard = [
    [
      { text: "Approve", callback_data: `reg:approve:${user.id}` },
      { text: "Reject", callback_data: `reg:reject:${user.id}` },
    ],
  ];

  const lines = [
    "<b>New user registration pending approval</b>",
    "",
    `<b>Name:</b> ${user.name}`,
    `<b>Email:</b> ${user.email ?? "—"}`,
    `<b>Phone:</b> ${user.phone ?? "—"}`,
    `<b>Role:</b> ${user.role ?? "not_yet_role"}`,
    `<b>Source IP:</b> ${user.ipAddress ?? "unknown"}`,
    ...(user.userAgent ? [`<b>Device:</b> ${user.userAgent}`] : []),
    "",
    "The account cannot log in until an administrator approves it.",
    "Tap Approve to allow login, or Reject to delete the account.",
  ];

  try {
    await sendTelegramMessage("security", lines.join("\n"), {
      inlineKeyboard: keyboard,
      silent: false,
    });
  } catch (error) {
    // Best-effort: the alert must never block registration.
    console.error("[auth] Failed to send new-user registration Telegram alert:", error);
  }
}

// Set the session cookie that src/middleware.ts checks to authenticate
// dashboard requests. Mirrors the cookie written client-side by writeStoredSession.
//
// When `remember` is true the cookie persists for 30 days (SESSION_TTL_SECONDS);
// otherwise it is a browser-session cookie that is cleared when the browser closes.
async function setSessionCookie(user: SessionUser, remember = false): Promise<void> {
  const payload = encodeURIComponent(JSON.stringify({ user, lastSeen: Date.now() }));
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_KEY, payload, {
    ...(remember ? { maxAge: SESSION_TTL_SECONDS } : {}),
    path: "/",
    sameSite: "lax",
    // Only send the session cookie over HTTPS in production.
    secure: process.env.NODE_ENV === "production",
  });
}

async function handleLocalAuth(body: {
  action?: "login" | "register";
  fullName?: string;
  phone?: string;
  password?: string;
  confirmPassword?: string;
}) {
  // Local JSON fallback removed - Prisma is the single source of truth
  return Response.json(
    { message: "Local authentication fallback is no longer available. Please ensure the database is running." },
    { status: 503 }
  );
}

// Generate a numeric OTP of the configured length
function generateOtp(length: number): string {
  let otp = "";
  for (let i = 0; i < length; i++) {
    otp += Math.floor(Math.random() * 10);
  }
  return otp;
}

// Create a fresh email verification OTP for a user, invalidating any
// previous unused codes, and send it via email. Returns the expiry in minutes.
async function issueEmailVerificationOtp(userId: string, email: string): Promise<number> {
  const otpLength = Number(process.env.OTP_LENGTH) || 6;
  const otpExpiresInMinutes = Number(process.env.OTP_EXPIRES_IN_MINUTES) || 10;

  await prisma.emailVerificationToken.updateMany({
    where: { userId, used: false },
    data: { used: true },
  });

  const otp = generateOtp(otpLength);
  const expiresAt = new Date(Date.now() + otpExpiresInMinutes * 60 * 1000);

  await prisma.emailVerificationToken.create({
    data: { userId, token: otp, expiresAt },
  });

  const emailResult = await sendVerificationEmail({
    to: email,
    otp,
    expiresInMinutes: otpExpiresInMinutes,
  });

  if (!emailResult.success) {
    console.error("[auth] Failed to send verification email:", emailResult.error);
  }

  return otpExpiresInMinutes;
}

// Verify the OTP submitted after registration. On success the user's
// emailVerified flag is set and a session is established.
async function handleVerifyEmail(body: { email?: string; otp?: string; remember?: boolean }) {
  const email = body.email?.trim();
  const otp = body.otp?.trim();

  if (!email || !otp) {
    return Response.json({ message: "Email and verification code are required." }, { status: 400 });
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    return Response.json({ message: "Invalid email or verification code." }, { status: 400 });
  }

  if (user.emailVerified) {
    return Response.json({ message: "This email is already verified. Please login." }, { status: 400 });
  }

  const tokenRecord = await prisma.emailVerificationToken.findFirst({
    where: {
      userId: user.id,
      token: otp,
      used: false,
      expiresAt: { gt: new Date() },
    },
  });

  if (!tokenRecord) {
    await prisma.emailVerificationToken.updateMany({
      where: { userId: user.id, token: otp, used: false },
      data: { attempts: { increment: 1 } },
    });
    return Response.json({ message: "Invalid or expired verification code." }, { status: 400 });
  }

  const maxAttempts = Number(process.env.OTP_MAX_ATTEMPTS) || 5;
  if (tokenRecord.attempts >= maxAttempts) {
    return Response.json({ message: "Too many attempts. Please request a new code." }, { status: 400 });
  }

  // Mark the token used and verify the user's email.
  await prisma.emailVerificationToken.update({
    where: { id: tokenRecord.id },
    data: { used: true },
  });

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { emailVerified: true },
    include: { profile: true, userRoles: { include: { role: true } } },
  });

  const dbRole = getUserRoleName(updated);
  const isIntern = updated.profile?.employeeType === "intern" || updated.profile?.position === "Internship";
  const baseRole = dbRole ? prismaRoleToClient(dbRole) : "not_yet_role";
  const clientRole: UserRole =
    isIntern && (baseRole === "staff" || baseRole === "not_yet_role") ? "intern" : baseRole;

  const sessionUser: SessionUser = {
    id:        updated.id,
    username:  updated.name,
    name:      updated.profile?.name || updated.name,
    email:     updated.email,
    phone:     updated.profile?.phone || updated.phone,
    role:      clientRole,
    staffId:   updated.id,
    photoUrl:  updated.profile?.photoUrl || undefined,
  };

  await setSessionCookie(sessionUser, body.remember === true);

  return Response.json({ user: sessionUser, message: "Email verified successfully." });
}

// Resend a verification code to a not-yet-verified account.
async function handleResendVerification(body: { email?: string }) {
  const email = body.email?.trim();
  if (!email) {
    return Response.json({ message: "Email is required." }, { status: 400 });
  }

  const user = await prisma.user.findUnique({ where: { email } });
  // Always return success to avoid leaking which emails are registered.
  if (!user || user.emailVerified) {
    return Response.json({ message: "If an unverified account exists with this email, a new code has been sent." });
  }

  await issueEmailVerificationOtp(user.id, email);

  return Response.json({ message: "If an unverified account exists with this email, a new code has been sent." });
}

async function handleForgotPassword(body: { email?: string }) {
  const email = body.email?.trim();
  if (!email) {
    return Response.json({ message: "Email is required." }, { status: 400 });
  }

  const emailResult = validateEmail(email);
  if (!emailResult.valid && emailResult.error) {
    return Response.json({ message: emailResult.error }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { email },
  });

  // Always return success to prevent email enumeration
  if (!user) {
    return Response.json({ message: "If an account exists with this email, a reset code has been sent." });
  }

  // Invalidate any existing unused tokens for this user
  await prisma.passwordResetToken.updateMany({
    where: { userId: user.id, used: false },
    data: { used: true },
  });

  const otpLength = Number(process.env.OTP_LENGTH) || 6;
  const otpExpiresInMinutes = Number(process.env.OTP_EXPIRES_IN_MINUTES) || 10;
  const otp = generateOtp(otpLength);
  const expiresAt = new Date(Date.now() + otpExpiresInMinutes * 60 * 1000);

  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      token: otp,
      expiresAt,
    },
  });

  const emailResult2 = await sendOtpEmail({
    to: email,
    otp,
    expiresInMinutes: otpExpiresInMinutes,
  });

  if (!emailResult2.success) {
    console.error("[auth] Failed to send OTP email:", emailResult2.error);
    // Still return success to the client; the token is stored in DB
  }

  return Response.json({ message: "If an account exists with this email, a reset code has been sent." });
}

async function handleVerifyOtp(body: { email?: string; otp?: string }) {
  const email = body.email?.trim();
  const otp = body.otp?.trim();

  if (!email || !otp) {
    return Response.json({ message: "Email and OTP code are required." }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user) {
    return Response.json({ message: "Invalid email or OTP code." }, { status: 400 });
  }

  const tokenRecord = await prisma.passwordResetToken.findFirst({
    where: {
      userId: user.id,
      token: otp,
      used: false,
      expiresAt: { gt: new Date() },
    },
  });

  if (!tokenRecord) {
    // Increment attempts on any matching token (even expired) to track abuse
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id, token: otp, used: false },
      data: { attempts: { increment: 1 } },
    });
    return Response.json({ message: "Invalid or expired OTP code." }, { status: 400 });
  }

  const maxAttempts = Number(process.env.OTP_MAX_ATTEMPTS) || 5;
  if (tokenRecord.attempts >= maxAttempts) {
    return Response.json({ message: "Too many attempts. Please request a new code." }, { status: 400 });
  }

  // Mark token as verified (not yet used, but validated)
  // We keep used=false so the reset-password step can consume it
  return Response.json({
    message: "OTP verified successfully.",
    resetToken: tokenRecord.id, // return the token ID as a one-time reset reference
  });
}

async function handleResetPassword(body: { resetToken?: string; newPassword?: string }) {
  const resetToken = body.resetToken?.trim();
  const newPassword = body.newPassword?.trim();

  if (!resetToken || !newPassword) {
    return Response.json({ message: "Reset token and new password are required." }, { status: 400 });
  }

  const passwordResult = validatePassword(newPassword);
  if (!passwordResult.valid && passwordResult.error) {
    return Response.json({ message: passwordResult.error }, { status: 400 });
  }

  const tokenRecord = await prisma.passwordResetToken.findFirst({
    where: {
      id: resetToken,
      used: false,
      expiresAt: { gt: new Date() },
    },
    include: { user: true },
  });

  if (!tokenRecord) {
    return Response.json({ message: "Invalid or expired reset token." }, { status: 400 });
  }

  const hashedPassword = await bcrypt.hash(newPassword, 10);

  await prisma.user.update({
    where: { id: tokenRecord.userId },
    data: { password: hashedPassword },
  });

  // Mark token as used
  await prisma.passwordResetToken.update({
    where: { id: resetToken },
    data: { used: true },
  });

  // Invalidate all other unused tokens for this user
  await prisma.passwordResetToken.updateMany({
    where: { userId: tokenRecord.userId, used: false },
    data: { used: true },
  });

  return Response.json({ message: SUCCESS_MESSAGES.passwordChanged });
}

async function findExistingPrismaUser(fullName: string, email: string | null, phone: string | null) {
  const whereConditions: any[] = [];
  if (fullName) whereConditions.push({ name: { equals: fullName, mode: "insensitive" } });
  if (email) whereConditions.push({ email: { equals: email, mode: "insensitive" } });
  if (phone) whereConditions.push({ phone });

  return prisma.user.findFirst({
    where: { OR: whereConditions },
    include: { profile: true, userRoles: { include: { role: true } } },
  });
}

export async function POST(request: Request) {
  const body = (await request.json()) as {
    action?: "login" | "register" | "forgot-password" | "verify-otp" | "reset-password" | "verify-email" | "resend-verification";
    fullName?: string;
    username?: string; // backward compatibility
    email?: string;
    phone?: string;
    password?: string;
    newPassword?: string;
    confirmPassword?: string;
    resetToken?: string;
    otp?: string;
    remember?: boolean; // "Remember me" — keep the session for 30 days
    role?: unknown; // explicitly rejected - role is assigned by administrator
  };

  // ── Centralized Zod validation (Phase 2) ──────────────────────────────────
  // Reject malformed / oversized / unexpected input before any auth logic runs.
  const parsed = validateOrRespond(authActionSchema, body);
  if (parsed.kind === "error") return parsed.response;

  const action = body.action === "register" ? "register" : body.action === "login" ? "login" : (body.action as string);

  // ── Request size guard (reject oversized JSON bodies early) ───────────────
  if (!isWithinSizeLimit(request.headers, 16 * 1024)) {
    return Response.json({ message: "Request body is too large." }, { status: 413 });
  }

  // ── Rate limiting (anti brute-force / abuse) ──────────────────────────────
  // Per-IP, per-action sliding window. Uses a distributed store when configured
  // (see configureRateLimitStore), otherwise an in-memory fallback.
  const ip = clientIpFromHeaders(request.headers);
  // Capture the client device (User-Agent) so security alerts can report which
  // device triggered the event (parsed into device/OS/browser downstream).
  const userAgent = request.headers.get("user-agent") ?? undefined;
  const preset: RateLimitPreset =
    action === "login"
      ? "login"
      : action === "forgot-password" || action === "reset-password"
        ? "passwordReset"
        : "verify";
  const [limitCount, windowMs] = RATE_LIMIT_PRESETS[preset];
  const limit = await rateLimitAsync(`auth:${preset}:${ip}`, limitCount, windowMs);
  if (limit.status === "denied") {
    logSecurityEvent("LOGIN_RATE_LIMITED", { actorId: null, ipAddress: ip, userAgent, metadata: { preset } }, { alert: true, priority: "high" });
    return Response.json(
      { message: "Too many attempts. Please wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  // ── Forgot Password ─────────────────────────────────────────────────────────
  if (action === "forgot-password") {
    return handleForgotPassword(body);
  }

  // ── Verify Email (post-registration) ──────────────────────────────────────────
  if (action === "verify-email") {
    return handleVerifyEmail(body);
  }

  // ── Resend Email Verification ───────────────────────────────────────────────
  if (action === "resend-verification") {
    return handleResendVerification(body);
  }

  // ── Verify OTP ──────────────────────────────────────────────────────────────
  if (action === "verify-otp") {
    return handleVerifyOtp(body);
  }

  // ── Reset Password ──────────────────────────────────────────────────────────
  if (action === "reset-password") {
    return handleResetPassword(body);
  }

  // ── Validate the optional self-registration role ──
  // New users may choose "staff" or "intern". Any other value is rejected;
  // leaving it empty/undefined defaults to "not yet role" (assigned below).
  let requestedRole: RoleName = RoleName.NOT_YET_ROLE;
  if (action === "register" && body.role !== undefined && body.role !== null && body.role !== "") {
    if (body.role === "staff") {
      requestedRole = RoleName.STAFF;
    } else if (body.role === "intern") {
      requestedRole = RoleName.INTERNSHIP;
    } else {
      return Response.json(
        { message: "Invalid role. Choose either staff or intern." },
        { status: 400 }
      );
    }
  }

  // Resolve full name (prefer fullName, fall back to username for backward compatibility)
  const fullNameInput = body.fullName ?? body.username ?? "";
  const fullName = fullNameInput.trim();
  const email = body.email?.trim() || null;
  const phone = body.phone?.trim() || null;
  const password = body.password ?? "";
  const confirmPassword = body.confirmPassword ?? "";

  // ── Field validation ──
  const errors: Record<string, string> = {};

  // For login: require either fullName or email
  if (action === "login") {
    if (!fullName && !email) {
      errors.fullName = "Full name or email is required.";
    } else if (fullName) {
      const fullNameResult = validateFullName(fullName);
      if (!fullNameResult.valid && fullNameResult.error) errors.fullName = fullNameResult.error;
    }
    if (email) {
      const emailResult = validateEmail(email);
      if (!emailResult.valid && emailResult.error) errors.email = emailResult.error;
    }
  } else {
    // Register: fullName required
    const fullNameResult = validateFullName(fullName);
    if (!fullNameResult.valid && fullNameResult.error) errors.fullName = fullNameResult.error;
  }

  if (action === "register") {
    const phoneResult = validatePhone(phone ?? "");
    if (!phoneResult.valid && phoneResult.error) errors.phone = phoneResult.error;
  } else if (phone) {
    const phoneResult = validatePhone(phone);
    if (!phoneResult.valid && phoneResult.error) errors.phone = phoneResult.error;
  }

  const passwordResult = validatePassword(password);
  if (!passwordResult.valid && passwordResult.error) errors.password = passwordResult.error;

  if (action === "register") {
    const confirmResult = validateConfirmPassword(password, confirmPassword);
    if (!confirmResult.valid && confirmResult.error) errors.confirmPassword = confirmResult.error;
  }

  if (Object.keys(errors).length > 0) {
    return Response.json(
      { message: "Validation failed. Please correct the errors and try again.", errors },
      { status: 400 }
    );
  }

  let existingUser: Awaited<ReturnType<typeof findExistingPrismaUser>>;
  try {
    existingUser = await findExistingPrismaUser(fullName, email, phone);
  } catch (error) {
    if (isDatabaseConnectionError(error)) {
      console.warn("[auth] Database unavailable. Using local JSON fallback.");
      return handleLocalAuth({ action: action as "login" | "register", fullName, phone, password, confirmPassword });
    }
    throw error;
  }

  console.log("[auth] Auth attempt:", { action, fullName, userFound: !!existingUser });

  if (action === "register" && existingUser) {
    return Response.json(
      { message: "This full name or phone number is already registered. Please login instead." },
      { status: 409 }
    );
  }

  if (action === "login" && !existingUser) {
    // Generic message to avoid revealing whether an account exists.
    return Response.json(
      { message: "Invalid credentials. Please try again." },
      { status: 401 }
    );
  }

  // ── LOGIN ─────────────────────────────────────────────────────────────────
  if (existingUser) {
    const passwordMatch = await bcrypt.compare(password, existingUser.password);

    console.log("[auth] Password check:", { passwordMatch, dbRole: getUserRoleName(existingUser) });

    if (!passwordMatch) {
      logSecurityEvent("LOGIN_FAILED", { actorId: existingUser.id, ipAddress: ip, userAgent, metadata: { reason: "bad_password" } }, { alert: true, priority: "high" });
      // Generic message to avoid revealing whether the account exists.
      return Response.json(
        { message: "Invalid credentials. Please try again." },
        { status: 401 }
      );
    }

    // Block users whose employment has ended (e.g. resigned) from logging in.
    const blockedMessage = loginBlockedMessage(existingUser.status);
    if (blockedMessage) {
      logSecurityEvent("LOGIN_BLOCKED", { actorId: existingUser.id, ipAddress: ip, userAgent, metadata: { reason: "employment_status", status: existingUser.status } }, { alert: true, priority: "high" });
      return Response.json({ message: blockedMessage }, { status: 403 });
    }

    // Block login until an administrator has approved the account. New
    // self-registrations are created with pendingApproval = true and must be
    // reviewed (via Telegram alert) before the user can log in.
    if (existingUser.pendingApproval) {
      logSecurityEvent("LOGIN_BLOCKED", { actorId: existingUser.id, ipAddress: ip, userAgent, metadata: { reason: "pending_approval" } }, { alert: true, priority: "high" });
      return Response.json(
        {
          message: "Your account is pending admin approval. Please wait for an administrator to approve your account before logging in.",
          requiresApproval: true,
        },
        { status: 403 }
      );
    }

    // Block login until the email has been verified via OTP.
    if (!existingUser.emailVerified) {
      return Response.json(
        {
          message: "Please verify your email before logging in. Enter the code we sent you.",
          requiresVerification: true,
          email: (existingUser as any).email,
        },
        { status: 403 }
      );
    }

    const dbRole = getUserRoleName(existingUser);
    const savedProfile = existingUser.profile;
    const isIntern = existingUser.profile?.employeeType === "intern" || existingUser.profile?.position === "Internship";
    const baseRole = dbRole ? prismaRoleToClient(dbRole) : "not_yet_role";
    const clientRole: UserRole =
      isIntern && (baseRole === "staff" || baseRole === "not_yet_role")
        ? "intern"
        : baseRole;

    const sessionUser: SessionUser = {
      id:        existingUser.id,
      username:  existingUser.name,
      name:      existingUser.profile?.name || existingUser.name,
      email:     (existingUser as any).email,
      phone:     existingUser.profile?.phone || existingUser.phone,
      role:      clientRole,
      staffId:   existingUser.id,
      photoUrl:  existingUser.profile?.photoUrl || savedProfile?.photoUrl || undefined,
    };

    // Establish the server-side session cookie so the middleware recognises
    // the user as authenticated on subsequent requests (e.g. /dashboard).
    // Honour "Remember me" by persisting the cookie for 30 days.
    await setSessionCookie(sessionUser, body.remember === true);

    logSecurityEvent("LOGIN_SUCCESS", { actorId: sessionUser.id, ipAddress: ip, userAgent });
    return Response.json({ user: sessionUser });
  }

  // ── REGISTER ──────────────────────────────────────────────────────────────
  const hashedPassword = await bcrypt.hash(password, 10);

  const user = await prisma.user.create({
    data: {
      name:           fullName,
      email:          email,
      phone:          phone,
      password:       hashedPassword,
      emailVerified:  false,
      // New self-registrations require admin approval before the user can log in.
      pendingApproval: true,
    } as any,
  });

  // Assign the chosen role via UserRole relationship.
  // Defaults to not_yet_role when the user did not select staff/intern.
  const role = await prisma.role.upsert({
    where: { name: requestedRole },
    update: {},
    create: {
      id: crypto.randomUUID(),
      name: requestedRole,
      description: `Auto-created ${requestedRole} role`,
    } as Prisma.RoleUncheckedCreateInput,
  });
  await prisma.userRole.create({
    data: { userId: user.id, roleId: role.id },
  });

  // Notify administrators via Telegram so they can review and approve the
  // new account before the user is allowed to log in.
  void sendNewUserRegistrationAlert({
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    ipAddress: ip,
    userAgent,
    role: getUserRoleName(null) ?? requestedRole,
  });

  // Send an email verification OTP. The account is created but the user must
  // verify their email before a session is established and they can log in.
  let verificationSent = true;
  if (email) {
    try {
      await issueEmailVerificationOtp(user.id, email);
    } catch (error) {
      verificationSent = false;
      console.error("[auth] Failed to issue verification OTP:", error);
    }
  } else {
    verificationSent = false;
  }

  // Do NOT establish a session yet — the user must verify their email AND be
  // approved by an administrator before they can log in.
  return Response.json(
    {
      requiresVerification: true,
      requiresApproval: true,
      email: email,
      verificationSent,
      message: verificationSent
        ? "Account created. We sent a verification code to your email. An administrator must approve your account before you can log in."
        : "Account created, but we could not send a verification code. Please request a new one. An administrator must approve your account before you can log in.",
    },
    { status: 201 }
  );
}
