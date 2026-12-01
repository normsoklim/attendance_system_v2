// src/shared/constants/index.ts
// Shared application constants used across frontend and backend

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Regex Patterns
// └─────────────────────────────────────────────────────────────────────────────

export const REGEX = {
  // Strong password: min 8 chars, 1 uppercase, 1 lowercase, 1 digit, 1 special char
  STRONG_PASSWORD: /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{8,}$/,
  // Cambodian phone: 09X XXX XXX or +855 9X XXX XXX (optional spaces)
  PHONE: /^(\+855|0)[1-9]\d{7,8}$/,
  // Email
  EMAIL: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  // Full name: letters and spaces only, Unicode-aware
  FULL_NAME: /^[\p{L}\s]+$/u,
  // Alphanumeric with spaces
  ALPHANUMERIC_SPACES: /^[a-zA-Z0-9\s]+$/,
  // UUID
  UUID: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Error Messages
// └─────────────────────────────────────────────────────────────────────────────

export const ERROR_MESSAGES = {
  required: (field: string) => `${field} is required.`,
  minLength: (field: string, min: number) => `${field} must be at least ${min} characters.`,
  maxLength: (field: string, max: number) => `${field} must be at most ${max} characters.`,
  invalidEmail: "Enter a valid email address.",
  invalidPhone: "Enter a valid phone number (e.g., 096123456 or +85596123456).",
  invalidName: "Full name must contain only letters and spaces.",
  invalidPassword:
    "Password must be at least 8 characters with uppercase, lowercase, number, and special character.",
  passwordMismatch: "Passwords do not match.",
  invalidUuid: "Invalid ID format.",
  notFound: (resource: string) => `${resource} not found.`,
  alreadyExists: (resource: string) => `${resource} already exists.`,
  unauthorized: "Unauthorized access.",
  forbidden: "You do not have permission to perform this action.",
  serverError: "An unexpected error occurred. Please try again later.",
  databaseUnavailable: "Database is currently unavailable. Please try again later.",
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Success Messages
// └─────────────────────────────────────────────────────────────────────────────

export const SUCCESS_MESSAGES = {
  created: (resource: string) => `${resource} created successfully.`,
  updated: (resource: string) => `${resource} updated successfully.`,
  deleted: (resource: string) => `${resource} deleted successfully.`,
  saved: "Changes saved successfully.",
  loginSuccess: "Login successful.",
  logoutSuccess: "Logged out successfully.",
  passwordChanged: "Password changed successfully.",
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Role Labels (for display)
// └─────────────────────────────────────────────────────────────────────────────

export const ROLE_LABELS: Record<string, string> = {
  staff: "Staff",
  boss: "Boss",
  hr: "HR",
  intern: "Intern",
  super_admin: "Super Admin",
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Attendance Status Labels
// └─────────────────────────────────────────────────────────────────────────────

export const ATTENDANCE_STATUS_LABELS: Record<string, string> = {
  present: "Present",
  late: "Late",
  absent: "Absent",
  permission: "Permission",
  early: "Early Leave",
  "joined event": "Joined Event",
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Permission / Correction Status Labels
// └─────────────────────────────────────────────────────────────────────────────

export const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Leave Type Labels
// └─────────────────────────────────────────────────────────────────────────────

export const LEAVE_TYPE_LABELS: Record<string, string> = {
  annual: "Annual Leave (AL)",
  sick: "Sick Leave (SL)",
  maternity: "Maternity / Paternity Leave",
  unpaid: "Unpaid Leave",
  special: "Special Leave",
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Attendance Action Labels
// └─────────────────────────────────────────────────────────────────────────────

export const ATTENDANCE_ACTION_LABELS: Record<string, string> = {
  morningIn: "Morning In",
  lunchOut: "Lunch Out",
  afternoonIn: "Afternoon In",
  endOut: "End Out",
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Employee Type Labels
// └─────────────────────────────────────────────────────────────────────────────

export const EMPLOYEE_TYPE_LABELS: Record<string, string> = {
  regular: "Regular",
  probation: "Probation",
  intern: "Intern",
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Pagination Defaults
// └─────────────────────────────────────────────────────────────────────────────

export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_PAGE_SIZE: 10,
  MAX_PAGE_SIZE: 100,
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Attendance Limits
// └─────────────────────────────────────────────────────────────────────────────

export const ATTENDANCE_LIMITS = {
  // Maximum distance in meters from approved location to consider check-in valid
  MAX_DISTANCE_M: 100,
  // GPS accuracy threshold in meters
  GPS_ACCURACY_THRESHOLD_M: 50,
  // Check-in window: minutes before shift start that early check-in is allowed
  EARLY_CHECK_IN_MINUTES: 30,
  // Late threshold: minutes after shift start to be considered late
  LATE_THRESHOLD_MINUTES: 15,
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ QR Token Settings
// └─────────────────────────────────────────────────────────────────────────────

export const QR_TOKEN = {
  // Token expiry in seconds (5 minutes)
  EXPIRY_SECONDS: 300,
  // Token length
  LENGTH: 32,
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ Session Settings
// └─────────────────────────────────────────────────────────────────────────────

export const SESSION = {
  // Session cookie name
  COOKIE_NAME: "attendx_session",
  // Session TTL in seconds (8 hours)
  TTL_SECONDS: 8 * 60 * 60,
} as const;

// ┌─────────────────────────────────────────────────────────────────────────────
// │ File Upload Limits
// └─────────────────────────────────────────────────────────────────────────────

export const UPLOAD = {
  // Max file size in bytes (5 MB)
  MAX_FILE_SIZE: 5 * 1024 * 1024,
  // Allowed image MIME types
  ALLOWED_IMAGE_TYPES: ["image/jpeg", "image/png", "image/webp"],
  // Allowed document MIME types
  ALLOWED_DOCUMENT_TYPES: ["application/pdf", "image/jpeg", "image/png"],
} as const;
