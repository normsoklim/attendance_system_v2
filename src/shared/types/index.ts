// src/shared/types/index.ts
// Shared TypeScript types used across frontend and backend

export type AttendanceStatus =
  | "present"
  | "absent"
  | "late"
  | "half_day"
  | "early_leave"
  | "incomplete"
  | "on_leave"
  | "holiday"
  | "day_off"
  | "joined_event";

/** Canonical order used by dropdowns and filters. */
export const ATTENDANCE_STATUSES: AttendanceStatus[] = [
  "present",
  "absent",
  "late",
  "half_day",
  "early_leave",
  "incomplete",
  "on_leave",
  "holiday",
  "day_off",
  "joined_event",
];

/** Consistent badge/accent colour per status. */
export const ATTENDANCE_STATUS_COLORS: Record<AttendanceStatus, string> = {
  present: "#228822",
  absent: "#dc2626",
  late: "#d97706",
  half_day: "#ca8a04",
  early_leave: "#2563eb",
  incomplete: "#b91c1c",
  on_leave: "#7c3aed",
  holiday: "#6b7280",
  day_off: "#9ca3af",
  joined_event: "#0891b2",
};

/** Maps a raw Prisma enum value (e.g. "EARLY_LEAVE") to the client value. */
export function attendanceStatusFromDb(value: string): AttendanceStatus {
  return value.toLowerCase() as AttendanceStatus;
}

/** Maps a client value back to the Prisma enum value (e.g. "early_leave" -> "EARLY_LEAVE"). */
export function attendanceStatusToDb(value: AttendanceStatus): string {
  return value.toUpperCase();
}
export type AttendanceAction = "morningIn" | "lunchOut" | "afternoonIn" | "endOut";
export type AttendanceLocation = {
  latitude?: number;
  longitude?: number;
  accuracyM?: number;
  nearestName?: string;
  distanceM?: number;
  insideApprovedArea?: boolean;
  source?: "gps" | "stored" | "unverified";
  verifiedAt?: string;
  warning?: string;
};
export type PermissionStatus = "pending" | "approved" | "rejected";
export type CorrectionStatus = "pending" | "approved" | "rejected";
export type UserRole = "staff" | "boss" | "admin" | "hr" | "intern" | "super_admin" | "not_yet_role";
export type EmployeeType = "regular" | "probation" | "intern";
export type WorkSchedule =
  | "NORMAL"
  | "AFTERNOON_SHIFT"
  | "EARLY"
  | "MORNING_SHIFT";
export type EmploymentStatus =
  | "active"
  | "on_leave"
  | "suspended"
  | "resigned"
  | "terminated"
  | "retired";

export type StaffMember = {
  id: string;
  name: string;
  appRole?: UserRole;
  role: string;
  department: string;
  cardId: string;
  employeeType: EmployeeType;
  /** Default work schedule for this profile (intern half-day morning/afternoon shifts). */
  workSchedule?: WorkSchedule;
  employmentStatus?: EmploymentStatus; // active | on_leave | suspended | resigned | terminated | retired
  permissionUsedDays?: number; // permission days consumed this year (approved + rejected-after-24h + absent; exempt roles = 0)
  permissionBreakdown?: { approved: number; rejected: number; absent: number }; // how the used total is composed
  permissionExempt?: boolean; // super_admin / admin / boss never consume permission
  joinDate: string; // ISO date e.g. "2024-01-15"
  startDate?: string; // ISO date e.g. "2024-01-15"
  endDate?: string; // ISO date e.g. "2025-01-15"
  departmentId?: string | null;
  photoUrl?: string;
  email?: string;
  phone?: string;
  gender?: string;
  dateOfBirth?: string;
  address?: string;
  /** True when the staff member has an active Telegram bot connection and
   *  reminders are enabled — drives the "Send QR to Telegram" action. */
  telegramConnected?: boolean;
};

export type AppUser = {
  id: string;
  staffId?: string;
  username: string;
  email?: string;
  phone?: string;
  password: string;
  role: UserRole;
  name: string;
  photoUrl?: string;
};

export type SessionUser = Omit<AppUser, "password">;

export type UserProfile = {
  userId: string;
  name: string;
  role: UserRole;
  photoUrl?: string;
  email?: string;
  phone?: string;
  gender?: string;
  dateOfBirth?: string;
  address?: string;
  position?: string;
  employeeType?: EmployeeType;
  workSchedule?: WorkSchedule;
  employmentStatus?: EmploymentStatus;
  bio?: string;
};

export type AttendanceRecord = {
  id: string;
  staffId: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  // Four-scan attendance fields
  morningIn?: string;
  lunchOut?: string;
  afternoonIn?: string;
  endOut?: string;
  status: AttendanceStatus;
  note: string;
};

export type LeaveType = "annual" | "sick" | "maternity" | "unpaid" | "special";

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  annual: "Annual Leave (AL)",
  sick: "Sick Leave (SL)",
  maternity: "Maternity / Paternity Leave",
  unpaid: "Unpaid Leave",
  special: "Special Leave",
};

export type PermissionRequest = {
  id: string;
  staffId: string;
  staffName?: string;
  days: number;
  fromDate: string;
  toDate?: string;
  returnDate?: string;
  leaveType: LeaveType;
  reason: string;
  requesterEmail?: string;
  status: PermissionStatus;
  createdAt: string;
  readAt?: string; // ISO timestamp – when boss/HR first viewed this request
  documentUrl?: string; // Upload document proof (e.g., hospital certificate for sick leave)
  managerComment?: string;
  reviewedBy?: string;
  reviewedAt?: string;
};

export type AttendanceCorrectionRequest = {
  id: string;
  staffId: string;
  staffName?: string;
  date: string;
  requestedCheckIn?: string;
  requestedLunchOut?: string;
  requestedAfternoonIn?: string;
  requestedCheckOut?: string;
  returnTime?: string; // For half-day event corrections: time of day the employee returns to work, e.g. "13:30"
  reason: string;
  status: CorrectionStatus;
  managerComment?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
};

export type AttendanceSnapshot = {
  users: AppUser[];
  profiles: UserProfile[];
  staff: StaffMember[];
  records: AttendanceRecord[];
  permissions: PermissionRequest[];
  corrections: AttendanceCorrectionRequest[];
  workRules: {
    start: string;
    end: string;
    earlyCheckInBefore?: string;
    onTimeFrom?: string;
    onTimeUntil?: string;
    lateAt?: string;
    dayOff: string[];
    lateAfterMinutes: number;
  };
};

export type PageType =
  | "dashboard"
  | "activity"
  | "attendance"
  | "face-enrollment"
  | "attendance-history"
  | "attendance-correction"
  | "staff"
  | "departments"
  | "schedule"
  | "calendar"
  | "permissions"
  | "my-permission"
  | "report"
  | "report-backup"
  | "reset-password"
  | "profile"
  | "user-management";

export const FULL_SNAPSHOT_PAGES: PageType[] = [
  "activity",
  "attendance-history",
  "staff",
  "report",
  "user-management",
];
