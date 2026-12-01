// src/app/lib/rbac.ts
// Client-safe Role-Based Access Control utilities
// Pure functions, no Prisma dependency

export type UserRole = "staff" | "intern" | "admin" | "hr" | "boss" | "super_admin" | "not_yet_role";

/**
 * Role hierarchy: higher index = more permissions
 */
export const ROLE_HIERARCHY: Record<UserRole, number> = {
  staff: 0,
  intern: 0,
  not_yet_role: 0,
  hr: 1,        // HR
  admin: 1,     // Admin
  boss: 1,      // Admin (legacy mapping)
  super_admin: 2,
};

/**
 * Check if a user has a role at or above the required level
 */
export function hasRoleAtLeast(userRole: UserRole, requiredRole: UserRole): boolean {
  return ROLE_HIERARCHY[userRole] >= ROLE_HIERARCHY[requiredRole];
}

/**
 * Check if a user can manage another user's role
 * A user can manage roles of users with a strictly lower hierarchy level
 */
export function canManageRole(actorRole: UserRole, targetRole: UserRole): boolean {
  return ROLE_HIERARCHY[actorRole] > ROLE_HIERARCHY[targetRole];
}

/**
 * Get the display label for a role
 */
export function getRoleLabel(role: UserRole): string {
  const labels: Record<UserRole, string> = {
    staff: "Staff",
    intern: "Intern",
    not_yet_role: "Not yet role",
    hr: "HR",
    admin: "Admin",
    boss: "Boss",
    super_admin: "Super Admin",
  };
  return labels[role];
}

/**
 * Roles that can be created by a given actor role
 */
export function creatableRoles(actorRole: UserRole): UserRole[] {
  switch (actorRole) {
    case "super_admin":
      return ["super_admin", "admin", "hr", "boss", "staff", "intern", "not_yet_role"];
    case "admin":
    case "boss":
      // Admins and Bosses may assign Staff, Intern, HR and Not-yet-role users.
      return ["staff", "intern", "hr", "not_yet_role"];
    case "hr":
      return ["staff", "intern", "not_yet_role"];
    default:
      return [];
  }
}
