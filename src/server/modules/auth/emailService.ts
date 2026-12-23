import nodemailer, { Transporter, SendMailOptions } from "nodemailer";

const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT) || 587;
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const SMTP_FROM = process.env.SMTP_FROM;

/**
 * Brand palette, mirrored from the app's design tokens in `src/app/globals.css`
 * so transactional email matches the product UI:
 *
 *   --company:        #086444
 *   --company-dark:   #054d34
 *   --company-light:  #0a7d55
 *   --company-glow:   rgba(8, 100, 68, 0.15)
 *   --company-subtle: rgba(8, 100, 68, 0.06)
 *   --law:            #228822
 *   --law-light:      #2a9e2a
 *
 * Email clients do not support CSS custom properties, so the values are inlined
 * here. Keep them in sync with globals.css.
 */
const BRAND = {
  /** Plain-text brand name, used in the `From` header. */
  name: "ANN & ASSOCIATE ATTENDANCE SYSTEM",
  /** HTML-escaped brand name, used inside the email body. */
  nameHtml: "ANN \u0026amp; ASSOCIATE ATTENDANCE SYSTEM",

  company: "#086444",
  companyDark: "#054d34",
  companyLight: "#0a7d55",
  glow: "rgba(8, 100, 68, 0.15)",
  subtle: "rgba(8, 100, 68, 0.06)",

  law: "#228822",
  lawLight: "#2a9e2a",

  // Solid hex equivalents of the translucent tokens, for clients that drop rgba.
  surface: "#f4f9f6",
  page: "#eef4f0",
  line: "#dcebe3",
  heading: "#0b3d2b",
  body: "#4a5f56",
  muted: "#7d8f88",
  onBrand: "#d7ece2",
} as const;

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (transporter) return transporter;

  // For development, fall back to Ethereal if SMTP credentials are missing
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    console.warn("[emailService] SMTP credentials not configured, using Ethereal test account");
    transporter = nodemailer.createTransport({
      host: "smtp.ethereal.email",
      port: 587,
      secure: false,
      auth: {
        user: "ethereal-user",
        pass: "ethereal-pass",
      },
    });
    return transporter;
  }

  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS,
    },
  });
  return transporter;
}

/** Escape user-supplied values before interpolating them into the HTML body. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "\u0026amp;")
    .replace(/</g, "\u0026lt;")
    .replace(/>/g, "\u0026gt;")
    .replace(/"/g, "\u0026quot;")
    .replace(/'/g, "\u0026#39;");
}

function resolveAppUrl(appUrl?: string): string {
  return appUrl || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}

function fromHeader(): string {
  return `"${BRAND.name}" <${SMTP_FROM || "noreply@example.com"}>`;
}

/**
 * Shared 600px email shell: brand-green gradient header, soft green card, muted
 * footer. Every transactional email in this file is rendered through it so the
 * three templates can never drift apart again.
 */
function renderEmailLayout(params: {
  documentTitle: string;
  subtitle: string;
  preheader: string;
  content: string;
  appUrl: string;
}): string {
  const { documentTitle, subtitle, preheader, content, appUrl } = params;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(documentTitle)}</title>
</head>
<body style="margin: 0; padding: 20px; background-color: ${BRAND.page}; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: ${BRAND.body};">
  <div style="display: none; max-height: 0; overflow: hidden; opacity: 0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px; margin: 0 auto; border-collapse: collapse;">
    <tr>
      <td style="background-color: ${BRAND.companyDark}; background-image: linear-gradient(135deg, ${BRAND.companyDark} 0%, ${BRAND.company} 55%, ${BRAND.companyLight} 100%); padding: 30px; border-radius: 8px 8px 0 0; text-align: center;">
        <h1 style="margin: 0; color: #ffffff; font-size: 20px; letter-spacing: 0.02em;">${BRAND.nameHtml}</h1>
        <p style="margin: 10px 0 0; color: ${BRAND.onBrand}; font-size: 14px;">${escapeHtml(subtitle)}</p>
      </td>
    </tr>
    <tr>
      <td style="background-color: ${BRAND.surface}; border: 1px solid ${BRAND.line}; border-top: none; border-radius: 0 0 8px 8px; padding: 30px;">
        ${content}
        <hr style="border: none; border-top: 1px solid ${BRAND.line}; margin: 24px 0 16px;">
        <p style="margin: 0; color: ${BRAND.muted}; font-size: 12px;">
          ${BRAND.nameHtml}<br>
          <a href="${escapeHtml(appUrl)}" style="color: ${BRAND.companyLight}; text-decoration: none;">${escapeHtml(appUrl)}</a>
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** The dashed one-time-code box, in brand green. */
function renderOtpBlock(otp: string): string {
  return `<div style="background-color: #ffffff; border: 2px dashed ${BRAND.company}; border-radius: 8px; padding: 20px; margin: 20px 0; text-align: center;">
            <span style="font-size: 32px; font-weight: bold; color: ${BRAND.company}; letter-spacing: 8px;">${escapeHtml(otp)}</span>
          </div>`;
}

/**
 * Call-to-action button. `company` is the default brand green; `law` uses the
 * secondary green so an action-required reminder reads differently from a
 * neutral informational email.
 */
function renderButton(
  href: string,
  label: string,
  variant: "company" | "law" = "company",
): string {
  const from = variant === "law" ? BRAND.law : BRAND.company;
  const to = variant === "law" ? BRAND.lawLight : BRAND.companyLight;

  return `<div style="text-align: center; margin: 24px 0;">
            <a href="${escapeHtml(href)}" style="display: inline-block; background-color: ${from}; background-image: linear-gradient(135deg, ${from} 0%, ${to} 100%); color: #ffffff; text-decoration: none; padding: 12px 28px; border-radius: 6px; font-size: 16px; font-weight: 600;">${escapeHtml(label)}</a>
          </div>`;
}

/** Small uppercase pill, used to flag a reminder as action-required. */
function renderStatusPill(label: string): string {
  return `<span style="display: inline-block; background-color: rgba(34, 136, 34, 0.12); color: ${BRAND.law}; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; padding: 4px 10px; border-radius: 999px;">${escapeHtml(label)}</span>`;
}

export interface SendOtpEmailParams {
  to: string;
  otp: string;
  expiresInMinutes: number;
  appUrl?: string;
}

export interface SendOtpEmailResult {
  success: boolean;
  messageId?: string;
  previewUrl?: string;
  error?: string;
}

export async function sendOtpEmail(params: SendOtpEmailParams): Promise<SendOtpEmailResult> {
  const transport = getTransporter();
  const appUrl = resolveAppUrl(params.appUrl);

  const content = `
          <h2 style="margin: 0 0 12px; color: ${BRAND.heading}; font-size: 20px;">Your OTP Code</h2>
          <p style="margin: 0; color: ${BRAND.body}; font-size: 16px;">You requested a password reset. Use the following one-time code to reset your password:</p>
          ${renderOtpBlock(params.otp)}
          <p style="margin: 0 0 8px; color: ${BRAND.body}; font-size: 14px;">This code will expire in <strong style="color: ${BRAND.heading};">${params.expiresInMinutes} minutes</strong>.</p>
          <p style="margin: 0; color: ${BRAND.body}; font-size: 14px;">If you didn't request this password reset, please ignore this email.</p>`;

  const mailOptions: SendMailOptions = {
    from: fromHeader(),
    to: params.to,
    subject: "Password Reset OTP Code",
    html: renderEmailLayout({
      documentTitle: "Password Reset OTP",
      subtitle: "Password Reset",
      preheader: `Your password reset code expires in ${params.expiresInMinutes} minutes.`,
      content,
      appUrl,
    }),
  };

  try {
    const info = await transport.sendMail(mailOptions);
    return {
      success: true,
      messageId: info.messageId,
      previewUrl: nodemailer.getTestMessageUrl(info) || undefined,
    };
  } catch (error) {
    console.error("[emailService] Failed to send OTP email:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export interface SendVerificationEmailParams {
  to: string;
  otp: string;
  expiresInMinutes: number;
  appUrl?: string;
}

/**
 * Send an email verification OTP after self-registration.
 * Mirrors sendOtpEmail but with verification-specific copy.
 */
export async function sendVerificationEmail(
  params: SendVerificationEmailParams
): Promise<SendOtpEmailResult> {
  const transport = getTransporter();
  const appUrl = resolveAppUrl(params.appUrl);

  const content = `
          <h2 style="margin: 0 0 12px; color: ${BRAND.heading}; font-size: 20px;">Confirm Your Email</h2>
          <p style="margin: 0; color: ${BRAND.body}; font-size: 16px;">Thanks for registering. Use the following one-time code to verify your email address and activate your account:</p>
          ${renderOtpBlock(params.otp)}
          <p style="margin: 0 0 8px; color: ${BRAND.body}; font-size: 14px;">This code will expire in <strong style="color: ${BRAND.heading};">${params.expiresInMinutes} minutes</strong>.</p>
          <p style="margin: 0; color: ${BRAND.body}; font-size: 14px;">If you didn't create an account, please ignore this email.</p>`;

  const mailOptions: SendMailOptions = {
    from: fromHeader(),
    to: params.to,
    subject: "Verify Your Email Address",
    html: renderEmailLayout({
      documentTitle: "Email Verification",
      subtitle: "Email Verification",
      preheader: `Your email verification code expires in ${params.expiresInMinutes} minutes.`,
      content,
      appUrl,
    }),
  };

  try {
    const info = await transport.sendMail(mailOptions);
    return {
      success: true,
      messageId: info.messageId,
      previewUrl: nodemailer.getTestMessageUrl(info) || undefined,
    };
  } catch (error) {
    console.error("[emailService] Failed to send verification email:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export interface SendAttendanceReminderEmailParams {
  to: string;
  staffName: string;
  /** Human-readable label of the missed event, e.g. "Morning Check-In". */
  eventTypeLabel: string;
  /** The work date the reminder is about, e.g. "27 November 2026". */
  date: string;
  appUrl?: string;
  /**
   * Optional attendance QR code (PNG). When provided it is embedded inline in
   * the email so the employee can scan it straight from their inbox.
   */
  qrPng?: Buffer;
}

/**
 * Send a "you forgot to check in / check out" reminder to a staff member's
 * email. Mirrors the other transactional emails but with reminder copy. When a
 * `qrPng` is supplied it is attached and shown inline above the call to action.
 */
export async function sendAttendanceReminderEmail(
  params: SendAttendanceReminderEmailParams
): Promise<SendOtpEmailResult> {
  const transport = getTransporter();
  const appUrl = resolveAppUrl(params.appUrl);

  // Inline QR block (only when an image was generated for the missed event).
  const qrBlock = params.qrPng
    ? `
          <div style="text-align: center; margin: 24px 0;">
            <img src="cid:attendance-qr" alt="Attendance QR Code" width="240" style="width: 240px; height: 240px; border: 1px solid ${BRAND.line}; border-radius: 8px; background-color: #ffffff;" />
            <p style="margin: 8px 0 0; color: ${BRAND.muted}; font-size: 13px;">Scan this QR code to record your ${escapeHtml(params.eventTypeLabel)}.</p>
          </div>`
    : "";

  const content = `
          <div style="margin: 0 0 12px;">${renderStatusPill("Action required")}</div>
          <h2 style="margin: 0 0 12px; color: ${BRAND.heading}; font-size: 20px;">Hi ${escapeHtml(params.staffName)},</h2>
          <p style="margin: 0 0 8px; color: ${BRAND.body}; font-size: 16px;">Our records show you have not recorded your <strong style="color: ${BRAND.heading};">${escapeHtml(params.eventTypeLabel)}</strong> for <strong style="color: ${BRAND.heading};">${escapeHtml(params.date)}</strong>.</p>
          <p style="margin: 0; color: ${BRAND.body}; font-size: 16px;">Please check in / out as soon as possible to keep your attendance accurate.</p>${qrBlock}
          ${renderButton(appUrl, "Open Attendance App", "law")}
          <p style="margin: 0; color: ${BRAND.body}; font-size: 14px;">If you already recorded it, please ignore this reminder.</p>`;

  const mailOptions: SendMailOptions = {
    from: fromHeader(),
    to: params.to,
    subject: `Reminder: You missed your ${params.eventTypeLabel}`,
    html: renderEmailLayout({
      documentTitle: "Attendance Reminder",
      subtitle: "Attendance Reminder",
      preheader: `You have not recorded your ${params.eventTypeLabel} for ${params.date}.`,
      content,
      appUrl,
    }),
    // Attach the QR as an inline image referenced by the cid above.
    attachments: params.qrPng
      ? [
          {
            filename: "attendance-qr.png",
            content: params.qrPng,
            cid: "attendance-qr",
            contentType: "image/png",
          },
        ]
      : undefined,
  };

  try {
    const info = await transport.sendMail(mailOptions);
    return {
      success: true,
      messageId: info.messageId,
      previewUrl: nodemailer.getTestMessageUrl(info) || undefined,
    };
  } catch (error) {
    console.error("[emailService] Failed to send attendance reminder email:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export interface SendPermissionReviewEmailParams {
  to: string;
  staffName: string;
  leaveType: string;
  days: number;
  fromDate: string;
  toDate: string;
  returnDate?: string;
  reason: string;
  status: "approved" | "rejected";
  reviewedBy: string;
  managerComment?: string;
  appUrl?: string;
}

/**
 * Send the leave/permission decision (approved or rejected) to the employee's
 * email address. Mirrors the other transactional emails but with review copy.
 */
export async function sendPermissionReviewEmail(
  params: SendPermissionReviewEmailParams
): Promise<SendOtpEmailResult> {
  const transport = getTransporter();
  const appUrl = resolveAppUrl(params.appUrl);
  const approved = params.status === "approved";
  const decisionLabel = approved ? "Approved" : "Rejected";
  const decisionColor = approved ? BRAND.company : "#991b1b";

  const content = `
          <div style="margin: 0 0 12px;">${renderStatusPill(decisionLabel)}</div>
          <h2 style="margin: 0 0 12px; color: ${BRAND.heading}; font-size: 20px;">Hi ${escapeHtml(params.staffName)},</h2>
          <p style="margin: 0 0 8px; color: ${BRAND.body}; font-size: 16px;">Your permission request has been <strong style="color: ${decisionColor};">${escapeHtml(decisionLabel.toLowerCase())}</strong>.</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 16px 0; border-collapse: collapse;">
            <tr>
              <td style="padding: 8px 0; color: ${BRAND.muted}; font-size: 14px; width: 40%;">Leave type</td>
              <td style="padding: 8px 0; color: ${BRAND.heading}; font-size: 14px; font-weight: 600;">${escapeHtml(params.leaveType)}</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; color: ${BRAND.muted}; font-size: 14px;">Duration</td>
              <td style="padding: 8px 0; color: ${BRAND.heading}; font-size: 14px; font-weight: 600;">${params.days} ${params.days > 1 ? "days" : "day"}</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; color: ${BRAND.muted}; font-size: 14px;">From</td>
              <td style="padding: 8px 0; color: ${BRAND.heading}; font-size: 14px; font-weight: 600;">${escapeHtml(params.fromDate)}</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; color: ${BRAND.muted}; font-size: 14px;">To</td>
              <td style="padding: 8px 0; color: ${BRAND.heading}; font-size: 14px; font-weight: 600;">${escapeHtml(params.toDate)}</td>
            </tr>
            ${params.returnDate ? `<tr>
              <td style="padding: 8px 0; color: ${BRAND.muted}; font-size: 14px;">Return date</td>
              <td style="padding: 8px 0; color: ${BRAND.heading}; font-size: 14px; font-weight: 600;">${escapeHtml(params.returnDate)}</td>
            </tr>` : ""}
            <tr>
              <td style="padding: 8px 0; color: ${BRAND.muted}; font-size: 14px;">Reason</td>
              <td style="padding: 8px 0; color: ${BRAND.heading}; font-size: 14px; font-weight: 600;">${escapeHtml(params.reason)}</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; color: ${BRAND.muted}; font-size: 14px;">Reviewed by</td>
              <td style="padding: 8px 0; color: ${BRAND.heading}; font-size: 14px; font-weight: 600;">${escapeHtml(params.reviewedBy)}</td>
            </tr>
            ${params.managerComment ? `<tr>
              <td style="padding: 8px 0; color: ${BRAND.muted}; font-size: 14px;">Comment</td>
              <td style="padding: 8px 0; color: ${BRAND.heading}; font-size: 14px; font-weight: 600;">${escapeHtml(params.managerComment)}</td>
            </tr>` : ""}
          </table>
          ${renderButton(appUrl, "Open Attendance App")}`;

  const mailOptions: SendMailOptions = {
    from: fromHeader(),
    to: params.to,
    subject: `Permission request ${decisionLabel.toLowerCase()}`,
    html: renderEmailLayout({
      documentTitle: `Permission ${decisionLabel}`,
      subtitle: `Permission ${decisionLabel}`,
      preheader: `Your permission request has been ${decisionLabel.toLowerCase()}.`,
      content,
      appUrl,
    }),
  };

  try {
    const info = await transport.sendMail(mailOptions);
    return {
      success: true,
      messageId: info.messageId,
      previewUrl: nodemailer.getTestMessageUrl(info) || undefined,
    };
  } catch (error) {
    console.error("[emailService] Failed to send permission review email:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
