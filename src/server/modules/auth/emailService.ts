import nodemailer, { Transporter, SendMailOptions } from "nodemailer";

const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT) || 587;
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const SMTP_FROM = process.env.SMTP_FROM;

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
  const appUrl = params.appUrl || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  const mailOptions: SendMailOptions = {
    from: `"Attendance System" <${SMTP_FROM || "noreply@example.com"}>`,
    to: params.to,
    subject: "Password Reset OTP Code",
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Password Reset OTP</title>
      </head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; border-radius: 8px 8px 0 0; text-align: center;">
          <h1 style="color: #fff; margin: 0; font-size: 24px;">Attendance System</h1>
          <p style="color: #fff; margin: 10px 0 0; opacity: 0.9;">Password Reset</p>
        </div>
        <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 8px 8px; border: 1px solid #e9ecef;">
          <h2 style="color: #495057; margin-top: 0; font-size: 20px;">Your OTP Code</h2>
          <p style="color: #6c757d; font-size: 16px;">You requested a password reset. Use the following one-time code to reset your password:</p>
          <div style="background: #fff; border: 2px dashed #667eea; padding: 20px; border-radius: 8px; text-align: center; margin: 20px 0;">
            <span style="font-size: 32px; font-weight: bold; color: #667eea; letter-spacing: 8px;">${params.otp}</span>
          </div>
          <p style="color: #6c757d; font-size: 14px;">This code will expire in <strong>${params.expiresInMinutes} minutes</strong>.</p>
          <p style="color: #6c757d; font-size: 14px;">If you didn't request this password reset, please ignore this email.</p>
          <hr style="border: none; border-top: 1px solid #e9ecef; margin: 20px 0;">
          <p style="color: #adb5bd; font-size: 12px;">Attendance System<br>${appUrl}</p>
        </div>
      </body>
      </html>
    `,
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
  const appUrl = params.appUrl || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  const mailOptions: SendMailOptions = {
    from: `"Attendance System" <${SMTP_FROM || "noreply@example.com"}>`,
    to: params.to,
    subject: "Verify Your Email Address",
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Email Verification</title>
      </head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; border-radius: 8px 8px 0 0; text-align: center;">
          <h1 style="color: #fff; margin: 0; font-size: 24px;">Attendance System</h1>
          <p style="color: #fff; margin: 10px 0 0; opacity: 0.9;">Email Verification</p>
        </div>
        <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 8px 8px; border: 1px solid #e9ecef;">
          <h2 style="color: #495057; margin-top: 0; font-size: 20px;">Confirm Your Email</h2>
          <p style="color: #6c757d; font-size: 16px;">Thanks for registering. Use the following one-time code to verify your email address and activate your account:</p>
          <div style="background: #fff; border: 2px dashed #667eea; padding: 20px; border-radius: 8px; text-align: center; margin: 20px 0;">
            <span style="font-size: 32px; font-weight: bold; color: #667eea; letter-spacing: 8px;">${params.otp}</span>
          </div>
          <p style="color: #6c757d; font-size: 14px;">This code will expire in <strong>${params.expiresInMinutes} minutes</strong>.</p>
          <p style="color: #6c757d; font-size: 14px;">If you didn't create an account, please ignore this email.</p>
          <hr style="border: none; border-top: 1px solid #e9ecef; margin: 20px 0;">
          <p style="color: #adb5bd; font-size: 12px;">Attendance System<br>${appUrl}</p>
        </div>
      </body>
      </html>
    `,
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
  const appUrl = params.appUrl || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  // Inline QR block (only when an image was generated for the missed event).
  const qrBlock = params.qrPng
    ? `
          <div style="text-align: center; margin: 24px 0;">
            <img src="cid:attendance-qr" alt="Attendance QR Code" width="240" style="width: 240px; height: 240px; border: 1px solid #e9ecef; border-radius: 8px; background: #fff;" />
            <p style="color: #6c757d; font-size: 13px; margin: 8px 0 0;">Scan this QR code to record your ${params.eventTypeLabel}.</p>
          </div>`
    : "";

  const mailOptions: SendMailOptions = {
    from: `"Attendance System" <${SMTP_FROM || "noreply@example.com"}>`,
    to: params.to,
    subject: `Reminder: You missed your ${params.eventTypeLabel}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Attendance Reminder</title>
      </head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); padding: 30px; border-radius: 8px 8px 0 0; text-align: center;">
          <h1 style="color: #fff; margin: 0; font-size: 24px;">Attendance System</h1>
          <p style="color: #fff; margin: 10px 0 0; opacity: 0.9;">Attendance Reminder</p>
        </div>
        <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 8px 8px; border: 1px solid #e9ecef;">
          <h2 style="color: #495057; margin-top: 0; font-size: 20px;">Hi ${params.staffName},</h2>
          <p style="color: #6c757d; font-size: 16px;">Our records show you have not recorded your <strong>${params.eventTypeLabel}</strong> for <strong>${params.date}</strong>.</p>
          <p style="color: #6c757d; font-size: 16px;">Please check in / out as soon as possible to keep your attendance accurate.</p>${qrBlock}
          <div style="text-align: center; margin: 24px 0;">
            <a href="${appUrl}" style="background: #d97706; color: #fff; text-decoration: none; padding: 12px 28px; border-radius: 6px; font-size: 16px; display: inline-block;">Open Attendance App</a>
          </div>
          <p style="color: #6c757d; font-size: 14px;">If you already recorded it, please ignore this reminder.</p>
          <hr style="border: none; border-top: 1px solid #e9ecef; margin: 20px 0;">
          <p style="color: #adb5bd; font-size: 12px;">Attendance System<br>${appUrl}</p>
        </div>
      </body>
      </html>
    `,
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
