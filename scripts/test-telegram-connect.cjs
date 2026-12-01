// scripts/test-telegram-connect.cjs
// Local end-to-end test for the Phase-1 Telegram connection flow.
// It creates a one-time link token for a real user, simulates Telegram
// delivering "/start <token>" to the local webhook, verifies the user record
// was updated, then restores the original values so no real data is changed.
//
// Run: node scripts/test-telegram-connect.cjs

const { PrismaClient } = require("@prisma/client");
const crypto = require("crypto");

const BASE = process.env.REMINDER_BASE_URL || "http://localhost:3000";
const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;

async function main() {
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findFirst({
      where: { userRoles: { some: {} } },
      select: {
        id: true,
        name: true,
        telegramId: true,
        telegramChatId: true,
        telegramUsername: true,
        telegramLinkedAt: true,
        telegramReviewNeeded: true,
      },
    });
    if (!user) throw new Error("No user found to test with.");

    console.log("Test user:", user.id, user.name);
    console.log("Before:", {
      telegramId: user.telegramId,
      telegramChatId: user.telegramChatId,
      telegramLinkedAt: user.telegramLinkedAt,
    });

    // 1) Create a one-time link token (mirrors createTelegramLinkToken).
    const token = crypto.randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.telegramLinkToken.updateMany({
      where: { userId: user.id, used: false },
      data: { used: true },
    });
    await prisma.telegramLinkToken.create({ data: { userId: user.id, token, expiresAt } });
    console.log("Created token:", token.slice(0, 8) + "…");

    // 2) Simulate Telegram delivering /start <token> to the webhook.
    const fakeChatId = 999000111;
    const update = {
      message: {
        message_id: 1,
        chat: { id: fakeChatId, type: "private" },
        from: { id: fakeChatId, first_name: "Test", username: "testuser" },
        text: `/start ${token}`,
      },
    };
    const res = await fetch(`${BASE}/api/v1/telegram/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-telegram-bot-api-secret-token": SECRET || "",
      },
      body: JSON.stringify(update),
    });
    console.log("Webhook HTTP", res.status, await res.text());

    // 3) Verify the user record was updated.
    const after = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        telegramId: true,
        telegramChatId: true,
        telegramUsername: true,
        telegramLinkedAt: true,
        telegramReviewNeeded: true,
      },
    });
    console.log("After:", after);

    const ok =
      after.telegramChatId === String(fakeChatId) &&
      after.telegramLinkedAt instanceof Date &&
      after.telegramUsername === "testuser";
    console.log(ok ? "✅ CONNECT FLOW PASSED" : "❌ CONNECT FLOW FAILED");

    // 4) Restore original values.
    await prisma.user.update({
      where: { id: user.id },
      data: {
        telegramId: user.telegramId,
        telegramChatId: user.telegramChatId,
        telegramUsername: user.telegramUsername,
        telegramLinkedAt: user.telegramLinkedAt,
        telegramReviewNeeded: user.telegramReviewNeeded,
      },
    });
    await prisma.telegramLinkToken.deleteMany({ where: { userId: user.id } });
    console.log("Restored original user data.");

    process.exit(ok ? 0 : 1);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});