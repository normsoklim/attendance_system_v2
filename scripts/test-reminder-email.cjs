// scripts/test-reminder-email.cjs
// Sends a REAL attendance reminder email (with the check-in QR embedded) to the
// given address using the app's SMTP configuration. Reports the result.
//
// Run: node --env-file=.env scripts/test-reminder-email.cjs [toEmail]

const nodemailer = require("nodemailer");
const QRCode = require("qrcode");

const TO = process.argv[2] || "normsoklim2@gmail.com";
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT) || 587;
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const SMTP_FROM = process.env.SMTP_FROM;

function esc(v) {
  return String(v).replace(/&/g, "&").replace(/</g, "<").replace(/>/g, ">");
}

function getTransporter() {
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    console.warn("[test-reminder-email] SMTP not configured -> using Ethereal test account (email will NOT reach Gmail).");
    return nodemailer.createTransport({
      host: "smtp.ethereal.email",
      port: 587,
      secure: false,
      auth: { user: "ethereal-user", pass: "ethereal-pass" },
    });
  }
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
}

async function main() {
  const staffName = "Normsok Lim";
  const eventTypeLabel = "Morning Check-In";
  const date = "1 December 2026";

  // A sample scan URL (the real flow uses the permanent check-in token).
  const scanUrl = `${APP_URL.replace(/\/$/, "")}/dashboard/attendance?attendanceToken=check-in&category=check-in`;
  const qrPng = await QRCode.toBuffer(scanUrl, {
    width: 600,
    margin: 2,
    color: { dark: "#0f1e1a", light: "#FFFFFF" },
  });

  const transport = getTransporter();

  const mailOptions = {
    from: `"Attendance System" <${SMTP_FROM || "noreply@example.com"}>`,
    to: TO,
    subject: `Reminder: You missed your ${eventTypeLabel}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"><title>Attendance Reminder</title></head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); padding: 30px; border-radius: 8px 8px 0 0; text-align: center;">
          <h1 style="color: #fff; margin: 0; font-size: 24px;">Attendance System</h1>
          <p style="color: #fff; margin: 10px 0 0; opacity: 0.9;">Attendance Reminder</p>
        </div>
        <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 8px 8px; border: 1px solid #e9ecef;">
          <h2 style="color: #495057; margin-top: 0; font-size: 20px;">Hi ${esc(staffName)},</h2>
          <p style="color: #6c757d; font-size: 16px;">Our records show you have not recorded your <strong>${esc(eventTypeLabel)}</strong> for <strong>${esc(date)}</strong>.</p>
          <p style="color: #6c757d; font-size: 16px;">Please check in / out as soon as possible to keep your attendance accurate.</p>
          <div style="text-align: center; margin: 24px 0;">
            <img src="cid:attendance-qr" alt="Attendance QR Code" width="240" style="width: 240px; height: 240px; border: 1px solid #e9ecef; border-radius: 8px; background: #fff;" />
            <p style="color: #6c757d; font-size: 13px; margin: 8px 0 0;">Scan this QR code to record your ${esc(eventTypeLabel)}.</p>
          </div>
          <div style="text-align: center; margin: 24px 0;">
            <a href="${esc(APP_URL)}" style="background: #d97706; color: #fff; text-decoration: none; padding: 12px 28px; border-radius: 6px; font-size: 16px; display: inline-block;">Open Attendance App</a>
          </div>
          <p style="color: #6c757d; font-size: 14px;">If you already recorded it, please ignore this reminder.</p>
          <hr style="border: none; border-top: 1px solid #e9ecef; margin: 20px 0;">
          <p style="color: #adb5bd; font-size: 12px;">Attendance System<br>${esc(APP_URL)}</p>
        </div>
      </body>
      </html>
    `,
    attachments: [
      {
        filename: "attendance-qr.png",
        content: qrPng,
        cid: "attendance-qr",
        contentType: "image/png",
      },
    ],
  };

  try {
    const info = await transport.sendMail(mailOptions);
    console.log(`✅ Reminder email SENT to ${TO} (messageId ${info.messageId})`);
    const preview = nodemailer.getTestMessageUrl(info);
    if (preview) console.log(`   Preview (Ethereal): ${preview}`);
    process.exit(0);
  } catch (err) {
    console.error(`❌ Failed to send reminder email: ${err && err.message ? err.message : err}`);
    process.exit(2);
  }
}

main();