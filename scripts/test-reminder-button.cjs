// scripts/test-reminder-button.cjs
// Sends a REAL attendance reminder to the user (default telegramId 6518808656)
// as a SINGLE Telegram photo message containing BOTH the scannable QR code AND
// the one-tap "Check in" inline button — exactly what the missed-reminder cron
// now sends. The button callback is att:check-in:<userId>.
//
// Run: node --env-file=.env scripts/test-reminder-button.cjs [telegramId]

const QRCode = require("qrcode");
const { PrismaClient } = require("@prisma/client");

const TELEGRAM_ID = process.argv[2] || "6518808656";
const BASE_APP_URL = process.env.NEXT_PUBLIC_APP_URL || "";

function esc(v) {
  return String(v).replace(/&/g, "&").replace(/</g, "<").replace(/>/g, ">");
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({
      where: { telegramId: TELEGRAM_ID },
      include: { profile: true },
    });
    if (!user) throw new Error(`No user with telegramId ${TELEGRAM_ID}`);
    console.log("User:", user.id, user.profile?.name || user.name);

    if (!user.telegramChatId) {
      await prisma.user.update({
        where: { id: user.id },
        data: { telegramChatId: TELEGRAM_ID, telegramLinkedAt: new Date(), telegramReviewNeeded: false, telegramRemindersEnabled: true },
      });
      console.log("Linked telegramChatId =", TELEGRAM_ID);
    }

    const token = process.env.TELEGRAM_REMINDER_TOKEN;
    if (!token) throw new Error("TELEGRAM_REMINDER_TOKEN not set");

    const staffName = user.profile?.name || user.name;
    const scanUrl = BASE_APP_URL || "https://attendancesystemv2.vercel.app";
    const qrPng = await QRCode.toBuffer(scanUrl, {
      width: 600,
      margin: 2,
      color: { dark: "#0f1e1a", light: "#FFFFFF" },
    });

    const caption = [
      `🔳 <b>Attendance Reminder</b>`,
      ``,
      `Hi ${esc(staffName)},`,
      `You have not recorded your <b>Morning Check-In</b>.`,
      ``,
      `Scan the QR below, or tap the button to record it instantly.`,
    ].join("\n");

    const form = new FormData();
    form.append("chat_id", TELEGRAM_ID);
    form.append("caption", caption);
    form.append("parse_mode", "HTML");
    form.append(
      "reply_markup",
      JSON.stringify({
        inline_keyboard: [[{ text: "✅ Check in", callback_data: `att:check-in:${user.id}` }]],
      }),
    );
    form.append("photo", new Blob([new Uint8Array(qrPng)], { type: "image/png" }), "attendance-qr.png");

    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json();
    if (data.ok) {
      console.log(`✅ QR + Check-in button SENT to chat ${TELEGRAM_ID} (message_id ${data.result.message_id})`);
    } else {
      console.error(`❌ Telegram rejected the message: ${data.error_code}: ${data.description}`);
      if (data.error_code === 403) {
        console.error("   → The user has NOT started a conversation with the reminder bot yet.");
      }
    }
    process.exit(data.ok ? 0 : 2);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });