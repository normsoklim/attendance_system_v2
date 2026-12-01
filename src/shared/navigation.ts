import type { PageType } from "@/shared/types";

export function isPrivilegedRole(role: string | undefined | null) {
  return role === "boss" || role === "hr" || role === "admin" || role === "super_admin";
}

export function canAccessPage(page: PageType, role: string | undefined | null) {
  const isPrivileged = isPrivilegedRole(role);
  switch (page) {
    case "dashboard":
    case "activity":
    case "report":
    case "reset-password":
      return isPrivileged || role === "admin";
    case "staff":
      return isPrivileged || role === "admin";
    case "permissions":
      return role !== "boss";
    case "my-permission":
      return role === "hr";
    case "attendance-correction":
      return role !== "boss" && role !== "hr";
    case "report-backup":
      return role !== "admin" && role !== "boss" && role !== "hr";
    case "super-admin-roles":
      return role === "super_admin" || role === "boss" || role === "admin";
    case "departments":
      return role === "super_admin" || role === "admin" || role === "hr";
    default:
      return true;
  }
}
