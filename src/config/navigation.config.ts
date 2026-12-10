import { ROUTES } from "./routes";
import { FACE_FEATURES_ENABLED } from "./features";

export type NavItem = {
  title: string;
  href: string;
};

export const NAVIGATION_ITEMS: NavItem[] = [
  { title: "Dashboard", href: ROUTES.DASHBOARD },
  // Hidden by default (FACE_FEATURES_ENABLED=false) — kept, not deleted.
  ...(FACE_FEATURES_ENABLED
    ? [{ title: "Face Enrollment", href: ROUTES.FACE_ENROLLMENT }]
    : []),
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
  { title: "User Management", href: ROUTES.USER_MANAGEMENT },
];
