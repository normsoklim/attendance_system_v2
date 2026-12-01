import { PrismaClient, Prisma, RoleName } from "@prisma/client";
import bcrypt from "bcryptjs";
import { encryptDepartmentId } from "../src/lib/department/department-id-crypto";

const prisma = new PrismaClient();

async function main() {
  console.log("🌱 Seeding database...");

  // ── Departments ────────────────────────────────────────────────────────
  // Ids are stored encrypted at rest (deterministic AES-256-GCM), so the same
  // department always resolves to the same stored id. Upsert by name keeps this
  // idempotent and also migrates any legacy plain-slug rows to encrypted ids.
  const departments = [
    { name: "Law Firm", description: "Legal services and counsel", sortOrder: 1 },
    { name: "Ann & Associate", description: "Associates and partnerships", sortOrder: 2 },
    { name: "Academic", description: "Academic and training programs", sortOrder: 3 },
  ];

  for (const dept of departments) {
    const id = encryptDepartmentId(dept.name);
    await prisma.department.upsert({
      where: { name: dept.name },
      update: { id, description: dept.description, sortOrder: dept.sortOrder },
      create: { id, name: dept.name, description: dept.description, sortOrder: dept.sortOrder },
    });
    console.log(`✓ Department: ${dept.name} (${dept.sortOrder})`);
  }

  // ── Roles ──────────────────────────────────────────────────────────────
  // Ensures every RoleName enum value exists in the database.
  const roles = [
    { name: RoleName.SUPER_ADMIN, description: "Super Administrator with full system access" },
    { name: RoleName.ADMIN, description: "Administrator / Boss role" },
    { name: RoleName.BOSS, description: "Boss role" },
    { name: RoleName.HR, description: "HR / Admin role" },
    { name: RoleName.INTERNSHIP, description: "Internship role" },
    { name: RoleName.NOT_YET_ROLE, description: "Default role for new users" },
    { name: RoleName.STAFF, description: "Regular staff member" },
    { name: RoleName.NOT_YET_ROLE, description: "User has not been assigned a role yet" },
  ];

  for (const role of roles) {
    await prisma.role.upsert({
      where: { name: role.name },
      update: { description: role.description },
      create: role as Prisma.RoleUncheckedCreateInput,
    });
    console.log(`✓ Role: ${role.name}`);
  }

  const superAdminRole = await prisma.role.findUnique({
    where: { name: RoleName.SUPER_ADMIN },
  });
  if (!superAdminRole) {
    throw new Error("SUPER_ADMIN role could not be resolved after seeding roles.");
  }

  // ── Super Admin User ───────────────────────────────────────────────────
  // Idempotent: re-running the seed updates the password/name instead of duplicating.
  const superAdminPhone = "+855961234567";
  const superAdminPassword = "SuperAdmin@2026"; // meets the strong password policy
  const hashedPassword = await bcrypt.hash(superAdminPassword, 10);

  const superAdminUser = await prisma.user.upsert({
    where: { phone: superAdminPhone },
    update: {
      name: "Super Admin",
      password: hashedPassword,
    },
    create: {
      name: "Super Admin",
      phone: superAdminPhone,
      password: hashedPassword,
    },
  });
  console.log(`✓ User: ${superAdminUser.name} (${superAdminUser.phone})`);

  // Assign the SUPER_ADMIN role to the super admin user.
  await prisma.userRole.upsert({
    where: {
      userId_roleId: {
        userId: superAdminUser.id,
        roleId: superAdminRole.id,
      },
    },
    update: {},
    create: {
      userId: superAdminUser.id,
      roleId: superAdminRole.id,
    },
  });
  console.log(`✓ UserRole: SUPER_ADMIN assigned to ${superAdminUser.name}`);

  // ── Super Admin Profile ────────────────────────────────────────────────
  await prisma.profile.upsert({
    where: { userId: superAdminUser.id },
    update: {
      name: "Super Admin",
      email: "superadmin@annattendance.com",
      phone: superAdminPhone,
      position: "System Administrator",
      employeeType: "regular",
    },
    create: {
      userId: superAdminUser.id,
      name: "Super Admin",
      email: "superadmin@annattendance.com",
      phone: superAdminPhone,
      position: "System Administrator",
      employeeType: "regular",
    },
  });
  console.log(`✓ Profile: ${superAdminUser.name}`);

  console.log("✅ Seed completed.");
  console.log("🔑 Super Admin login credentials:");
  console.log(`   Phone: ${superAdminPhone}`);
  console.log(`   Password: ${superAdminPassword}`);
  console.log("   → After login, the user is redirected to the dashboard with full feature access.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
