// src/server/modules/attendance/utils/checkOutStatus.ts
import { minutesFromTime, WORK_RULES } from "./attendanceData";

export function checkOutStatus(checkOut?: string) {
  if (!checkOut) {
    return { label: "Incomplete: Clock-Out Missing • Action Required", status: "late" };
  }

  const minutes = minutesFromTime(checkOut);
  const hour = Math.floor(minutes / 60);
  const time = `${String(hour % 12 || 12).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
  const difference = minutes - minutesFromTime(WORK_RULES.end);
  const duration = Math.abs(difference) < 60
    ? `${Math.abs(difference)}m`
    : `${Number((Math.abs(difference) / 60).toFixed(2))} hrs`;

  if (difference < 0) return { label: `Checked Out at ${time} • Early Departure (${duration} early)`, status: "early" };
  if (difference > 0) return { label: `Checked Out at ${time} • Late Check-Out (${duration})`, status: "late" };
  return { label: `Checked Out at ${time} • On Time`, status: "present" };
}
