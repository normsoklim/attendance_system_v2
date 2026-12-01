import { ROUTES } from "./routes";

export type NavItem = {
  title: string;
  href: string;
};

export const NAVIGATION_ITEMS: NavItem[] = [
  { title: "Dashboard", href: ROUTES.DASHBOARD },
  { title: "Face Enrollment", href: ROUTES.FACE_ENROLLMENT },
  { title: "Attendance", href: ROUTES.ATTENDANCE },
  { title: "Attendance History", href: ROUTES.ATTENDANCE_HISTORY },
  { title: "Attendance Corrections", href: ROUTES.ATTENDANCE_CORRECTIONS },
  { title: "Staff", href: ROUTES.STAFF },
  { title: "Departments", href: ROUTES.DEPARTMENTS },
  { title: "Schedules", href: ROUTES.SCHEDULES },
  { title: "Reports", href: ROUTES.REPORTS },
  { title: "Activities", href: ROUTES.ACTIVITIES },
  { title: "Permissions", href: ROUTES.PERMISSIONS },
  { title: "Profile", href: ROUTES.PROFILE },
  { title: "Super Admin Roles", href: ROUTES.SUPER_ADMIN_ROLES },
];
