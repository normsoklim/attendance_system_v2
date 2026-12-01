// scripts/test-telegram-disconnect.cjs
// Tests the disconnect flow: GET status -> DELETE -> GET status, verifies the
// user's reminders are disabled and chat id cleared, then restores the prior
// state so nothing is left changed.
//
// Run: node --env-file=.env scripts/test-telegram-disconnect.cjs [userId]

const { PrismaClient } = require("@prisma/client");
const BASE = process.env.REMINDER_BASE_URL || "http://localhost:3000";

async function main() {
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findFirst({
      where: { telegramId: "6518808656" },
      select: {
        id: true, name: true, telegramId: true, telegramChatId: true,
        telegramUsername: true, telegramLinkedAt: true,
        telegramReviewNeeded: true, telegramRemindersEnabled: true,
      },
    });
    if (!user) throw new Error("Test user not found.");
    console.log("User:", user.id, user.name);
    console.log("Before:", {
      chatId: user.telegramChatId,
      enabled: user.telegramRemindersEnabled,
      linkedAt: user.telegramLinkedAt,
    });

    const cookie = encodeURIComponent(
      JSON.stringify({ user: { id: user.id }, lastSeen: Date.now() }),
    );
    const headers = { Cookie: `ann_attendance_session=${cookie}` };

    const g1 = await fetch(`${BASE}/api/v1/telegram/connect`, { headers });
    console.log("GET before:", g1.status, await g1.text());

    const d = await fetch(`${BASE}/api/v1/telegram/connect`, { method: "DELETE", headers });
    console.log("DELETE:", d.status, await d.text());

    const g2 = await fetch(`${BASE}/api/v1/telegram/connect`, { headers });
    console.log("GET after:", g2.status, await g2.text());

    const after = await prisma.user.findUnique({
      where: { id: user.id },
      select: { telegramChatId: true, telegramRemindersEnabled: true, telegramLinkedAt: true },
    });
    console.log("DB after:", after);

    const ok = after.telegramRemindersEnabled === false && after.telegramChatId === null;
    console.log(ok ? "✅ DISCONNECT PASSED (reminders disabled, chat id cleared)" : "❌ DISCONNECT FAILED");

    // Restore prior state.
    await prisma.user.update({
      where: { id: user.id },
      data: {
        telegramChatId: user.telegramChatId,
        telegramUsername: user.telegramUsername,
        telegramLinkedAt: user.telegramLinkedAt,
        telegramReviewNeeded: user.telegramReviewNeeded,
        telegramRemindersEnabled: user.telegramRemindersEnabled,
      },
    });
    console.log("Restored prior state.");

    process.exit(ok ? 0 : 1);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });