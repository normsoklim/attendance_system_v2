// scripts/test-reminder-button.cjs
// Sends a REAL attendance reminder WITH the one-tap "Check in" inline button to
// the user whose Telegram id is given (default 6518808656), using the reminder
// bot (TELEGRAM_REMINDER_TOKEN). The button callback is att:check-in:<userId>,
// exactly what the webhook handles.
//
// Run: node --env-file=.env scripts/test-reminder-button.cjs [telegramId]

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
    console.log("Before:", { telegramChatId: user.telegramChatId, telegramLinkedAt: user.telegramLinkedAt });

    // Link the private chat id (= telegram id for private chats) if missing.
    if (!user.telegramChatId) {
      await prisma.user.update({
        where: { id: user.id },
        data: { telegramChatId: TELEGRAM_ID, telegramLinkedAt: new Date(), telegramReviewNeeded: false, telegramRemindersEnabled: true },
      });
      console.log("Linked telegramChatId =", TELEGRAM_ID);
    }

    // The reminder bot delivers the 1:1 reminders + owns the att: callback.
    const token = process.env.TELEGRAM_REMINDER_TOKEN;
    if (!token) throw new Error("TELEGRAM_REMINDER_TOKEN not set");

    const staffName = user.profile?.name || user.name;
    const lines = [
      `⏰ <b>Attendance Reminder</b>`,
      ``,
      `Hi ${esc(staffName)},`,
      `You have not recorded your <b>Morning Check-In</b> for 4 December 2026.`,
      ``,
      `Tap below to record it now, or open the app to check in / out.`,
      ...(BASE_APP_URL ? [``, `👉 <a href="${esc(BASE_APP_URL)}">Open Attendance App</a>`] : []),
    ];

    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TELEGRAM_ID,
        text: lines.join("\n"),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ Check in", callback_data: `att:check-in:${user.id}` }],
          ],
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json();
    if (data.ok) {
      console.log(`✅ Reminder + Check-in button SENT to chat ${TELEGRAM_ID} (message_id ${data.result.message_id})`);
    } else {
      console.error(`❌ Telegram rejected the message: ${data.error_code}: ${data.description}`);
      if (data.error_code === 403) {
        console.error("   → The user has NOT started a conversation with the reminder bot yet.");
        console.error("   → Open the reminder bot in Telegram and press Start, then retry.");
      }
    }
    process.exit(data.ok ? 0 : 2);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });