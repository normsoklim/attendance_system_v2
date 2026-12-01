// scripts/test-telegram-connect-endpoint.cjs
// Tests POST /api/v1/telegram/connect (deep-link generation) and GET status
// using a crafted session cookie for a real user. Cleans up tokens after.
//
// Run: node --env-file=.env scripts/test-telegram-connect-endpoint.cjs

const { PrismaClient } = require("@prisma/client");
const BASE = process.env.REMINDER_BASE_URL || "http://localhost:3000";

async function main() {
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findFirst({
      where: { userRoles: { some: {} } },
      select: { id: true, name: true },
    });
    if (!user) throw new Error("No user found.");
    console.log("Test user:", user.id, user.name);

    const cookie = encodeURIComponent(
      JSON.stringify({ user: { id: user.id }, lastSeen: Date.now() }),
    );

    // GET status
    const g = await fetch(`${BASE}/api/v1/telegram/connect`, {
      headers: { Cookie: `ann_attendance_session=${cookie}` },
    });
    console.log("GET status:", g.status, await g.text());

    // POST generate deep link
    const p = await fetch(`${BASE}/api/v1/telegram/connect`, {
      method: "POST",
      headers: { Cookie: `ann_attendance_session=${cookie}` },
    });
    const body = await p.text();
    console.log("POST connect:", p.status, body);

    let ok = false;
    try {
      const j = JSON.parse(body);
      ok = p.ok && typeof j.deepLink === "string" && j.deepLink.startsWith("https://t.me/");
    } catch {}
    console.log(ok ? "✅ CONNECT ENDPOINT PASSED" : "❌ CONNECT ENDPOINT FAILED");

    await prisma.telegramLinkToken.deleteMany({ where: { userId: user.id } });
    process.exit(ok ? 0 : 1);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });