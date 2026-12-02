// scripts/seed-demo-attendance.cjs
// Inserts sample attendance data so the dashboard / attendance-history UI
// (including the Working Hours column + filter) can be previewed.
//
// Run with:  node scripts/seed-demo-attendance.cjs
//
// It is safe to re-run: attendance rows are upserted by (userId, workDate).

const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");

const prisma = new PrismaClient();

// Today's calendar date (YYYY-MM-DD) in Cambodia time.
function todayInCambodia() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// Build a Date for a given YYYY-MM-DD + "HH:MM" in Cambodia (+07:00).
function at(dateStr, hhmm) {
  return new Date(`${dateStr}T${hhmm}:00+07:00`);
}

// Working minutes with the same rules as the app (08-12 + 13-17, lunch excluded,
// incomplete = 0). Mirrors src/server/modules/attendance/utils/workingHours.ts.
function workingMinutes(rec) {
  const toMin = (t) => (t ? t.getHours() * 60 + t.getMinutes() : null);
  const mi = toMin(rec.morningIn);
  // Auto-fill lunch check-out to 12:00 when forgotten (matches app logic).
  const loRaw = toMin(rec.lunchOut);
  const lo = loRaw === null ? 720 : loRaw;
  const ai = toMin(rec.afternoonIn);
  const eo = toMin(rec.endOut);
  if (mi === null || ai === null || eo === null) return 0;
  const morning = Math.max(0, Math.min(lo, 720) - Math.max(mi, 480));
  const afternoon = Math.max(0, Math.min(eo, 1020) - Math.max(ai, 780));
  return morning + afternoon;
}

const DEMO_PASSWORD = "Demo@12345";

// Each demo person + the scenario used for TODAY.
const PEOPLE = [
  { key: "alice", name: "Alice Demo", phone: "+85597000001", scenario: "full" },
  { key: "bob", name: "Bob Demo", phone: "+85597000002", scenario: "late" },
  { key: "carol", name: "Carol Demo", phone: "+85597000003", scenario: "forgot-lunch" },
  { key: "david", name: "David Demo", phone: "+85597000004", scenario: "left-early" },
  { key: "eve", name: "Eve Demo", phone: "+85597000005", scenario: "absent" },
  { key: "frank", name: "Frank Demo", phone: "+85597000006", scenario: "forgot-morning-lunch" },
];

// Return the four scan times + status for a scenario on a given date.
function scenarioFor(scenario, dateStr) {
  switch (scenario) {
    case "full":
      return { morningIn: at(dateStr, "08:00"), lunchOut: at(dateStr, "12:00"), afternoonIn: at(dateStr, "13:00"), endOut: at(dateStr, "17:00"), status: "PRESENT" };
    case "late":
      return { morningIn: at(dateStr, "08:20"), lunchOut: at(dateStr, "12:00"), afternoonIn: at(dateStr, "13:00"), endOut: at(dateStr, "17:00"), status: "LATE" };
    case "forgot-lunch":
      return { morningIn: at(dateStr, "08:00"), lunchOut: null, afternoonIn: at(dateStr, "13:00"), endOut: at(dateStr, "17:00"), status: "INCOMPLETE" };
    case "forgot-morning-lunch":
      // Forgot BOTH the morning check-in and the lunch check-out.
      return { morningIn: null, lunchOut: null, afternoonIn: at(dateStr, "13:00"), endOut: at(dateStr, "17:00"), status: "INCOMPLETE" };
    case "left-early":
      return { morningIn: at(dateStr, "08:00"), lunchOut: at(dateStr, "12:00"), afternoonIn: at(dateStr, "13:00"), endOut: at(dateStr, "16:00"), status: "EARLY_LEAVE" };
    case "absent":
    default:
      return { morningIn: null, lunchOut: null, afternoonIn: null, endOut: null, status: "ABSENT" };
  }
}

async function ensureStaffRole() {
  await prisma.role.upsert({
    where: { name: "STAFF" },
    update: {},
    create: { id: "role-staff-demo", name: "STAFF", description: "Regular staff member" },
  });
  return prisma.role.findUnique({ where: { name: "STAFF" } });
}

async function upsertPerson(person, roleId) {
  const password = await bcrypt.hash(DEMO_PASSWORD, 10);
  const user = await prisma.user.upsert({
    where: { phone: person.phone },
    update: { name: person.name, password },
    create: { name: person.name, phone: person.phone, password, emailVerified: true },
  });

  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId } },
    update: {},
    create: { userId: user.id, roleId },
  });

  await prisma.profile.upsert({
    where: { userId: user.id },
    update: { name: person.name, position: "Demo Staff", employeeType: "regular", employmentStatus: "active" },
    create: { userId: user.id, name: person.name, position: "Demo Staff", employeeType: "regular", employmentStatus: "active" },
  });

  return user;
}

async function upsertAttendance(userId, dateStr, scenario) {
  const s = scenarioFor(scenario, dateStr);
  const workDate = at(dateStr, "00:00");
  const totalWorkingMinutes = workingMinutes(s);

  const data = {
    morningIn: s.morningIn,
    lunchOut: s.lunchOut,
    afternoonIn: s.afternoonIn,
    endOut: s.endOut,
    status: s.status,
    totalWorkingMinutes,
    workSchedule: "NORMAL",
    note:
      scenario === "forgot-lunch"
        ? "Forgot lunch check-out"
        : scenario === "forgot-morning-lunch"
          ? "Forgot morning check-in and lunch check-out"
          : null,
  };

  await prisma.attendance.upsert({
    where: { userId_workDate: { userId, workDate } },
    update: data,
    create: { userId, workDate, ...data },
  });
}

async function main() {
  console.log("🌱 Seeding demo attendance data...");
  const role = await ensureStaffRole();
  if (!role) throw new Error("STAFF role could not be resolved.");

  const today = todayInCambodia();
  // Today + the previous 4 working days (skip weekends).
  const days = [];
  let cursor = today;
  while (days.length < 5) {
    const [y, m, d] = cursor.split("-").map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days.push(cursor);
    cursor = addDays(cursor, -1);
  }

  for (const person of PEOPLE) {
    const user = await upsertPerson(person, role.id);
    for (const dateStr of days) {
      // Today uses the person's scenario; earlier days are full present days
      // (except Eve, who stays absent) so the history has some variety.
      const scenario = dateStr === today ? person.scenario : person.scenario === "absent" ? "absent" : "full";
      await upsertAttendance(user.id, dateStr, scenario);
    }
    console.log(`✓ ${person.name} — today: ${person.scenario}`);
  }

  console.log("✅ Demo attendance seeded.");
  console.log("🔑 Demo staff login (password for all):", DEMO_PASSWORD);
  for (const person of PEOPLE) console.log(`   ${person.name}: ${person.phone}`);
  console.log("→ Log in as Super Admin (or a demo staff user) and open the Dashboard / Attendance History.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });