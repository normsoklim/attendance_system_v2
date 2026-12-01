const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();

(async () => {
  console.log("schedules", JSON.stringify(await p.companySchedule.findMany(), null, 2));
  console.log("tokens", await p.attendanceToken.count());
  console.log("events", await p.attendanceEvent.count());
  console.log("attendances", await p.attendance.count());
  const u = await p.user.findMany({
    select: { id: true, name: true, userRoles: { select: { role: { select: { name: true } } } } },
  });
  console.log("users", JSON.stringify(u, null, 2));
  await p.$disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
