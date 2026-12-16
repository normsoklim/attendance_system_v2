// src/server/modules/attendance/utils/attendanceReason.ts
import { getStatusForCheckIn, minutesFromTime, WORK_RULES } from "./attendanceData";
import type { AttendanceAction } from "@/shared/types";

export const MAX_ATTENDANCE_REASON_LENGTH = 500;

// The scheduled afternoon check-in is 13:30. There is no tolerance around the
// scheduled minute (same as the morning rule), so an afternoon check-in after
// 13:30 is considered late and must include a reason. This matches the shared
// `getEventLateAfterMinutes("AFTERNOON_IN")` threshold the server enforces.
const AFTERNOON_LATE_AFTER = "13:30";

export const ATTENDANCE_REASON_SUGGESTIONS: Record<AttendanceAction, string[]> = {
  morningIn: [
    "Sorry I am late", "Forgot to scan morning in", "Traffic jam", "Vehicle breakdown",
    "Weather", "Had an accident", "Not feeling well", "Forgot phone", "Internet issue",
  ],
  lunchOut: [
    "Personal Emergency", "Not Feeling Well", "Family Matter", "Heavy Traffic Avoidance",
  ],
  afternoonIn: [
    "Returning from lunch", "Traffic jam", "Vehicle breakdown",
  ],
  endOut: [
    "Personal Emergency", "Not Feeling Well", "Family Matter", "Leaving early",
  ],
};

export function requiresAttendanceReason(action: AttendanceAction, time: string) {
  const minutes = minutesFromTime(time);
  const endMinutes = minutesFromTime(WORK_RULES.end);

  switch (action) {
    case "morningIn":
      // Only a late morning check-in needs an explanation.
      return getStatusForCheckIn(time) === "late";
    case "afternoonIn":
      // A late afternoon check-in (after the afternoon grace period) needs an
      // explanation, mirroring the late morning check-in rule.
      return minutes > minutesFromTime(AFTERNOON_LATE_AFTER);
    case "lunchOut":
      // Normal lunch scans do not need a reason.
      return false;
    case "endOut":
      // Only leaving before the end of the working day needs an explanation.
      return minutes < endMinutes;
    default:
      return false;
  }
}
