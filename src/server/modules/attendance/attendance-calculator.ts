// src/server/modules/attendance/attendance-calculator.ts
// Working hour calculation from the four actual scan timestamps.
//
// Formula:
//   Working Minutes = (LunchOut - MorningIn) + (EndOut - AfternoonIn)
//
// Rules:
//   - Calculate in minutes to avoid floating-point errors
//   - If one event is missing, do not calculate the full working duration
//   - Do not assume lunch is always exactly one hour
//   - Recalculate when an authorized correction changes an event

export interface WorkingHoursResult {
  totalMinutes: number;
  totalHours: number;
  morningMinutes: number;
  afternoonMinutes: number;
  lunchBreakMinutes: number;
  isComplete: boolean;
  missingScans: string[];
  hasNegative: boolean;
  message: string;
}

function toMinutes(date: Date | null | undefined): number | null {
  if (!date) return null;
  return date.getHours() * 60 + date.getMinutes();
}

/**
 * Calculate working hours from four attendance event timestamps.
 * All times should be in the same timezone (Asia/Phnom_Penh).
 */
export function calculateWorkingHoursFromEvents({
  morningIn,
  lunchOut,
  afternoonIn,
  endOut,
}: {
  morningIn: Date | null;
  lunchOut: Date | null;
  afternoonIn: Date | null;
  endOut: Date | null;
}): WorkingHoursResult {
  const morningInM = toMinutes(morningIn);
  const lunchOutM = toMinutes(lunchOut);
  const afternoonInM = toMinutes(afternoonIn);
  const endOutM = toMinutes(endOut);

  const missingScans: string[] = [];
  if (morningInM === null) missingScans.push("Morning Check-In");
  if (lunchOutM === null) missingScans.push("Lunch Check-Out");
  if (afternoonInM === null) missingScans.push("Afternoon Check-In");
  if (endOutM === null) missingScans.push("End-of-Day Check-Out");

  const isComplete = missingScans.length === 0;

  let morningMinutes = 0;
  let afternoonMinutes = 0;
  let lunchBreakMinutes = 0;
  let hasNegative = false;

  if (morningInM !== null && lunchOutM !== null) {
    morningMinutes = Math.max(0, lunchOutM - morningInM);
    if (lunchOutM < morningInM) hasNegative = true;
  }

  if (afternoonInM !== null && endOutM !== null) {
    afternoonMinutes = Math.max(0, endOutM - afternoonInM);
    if (endOutM < afternoonInM) hasNegative = true;
  }

  if (lunchOutM !== null && afternoonInM !== null) {
    lunchBreakMinutes = Math.max(0, afternoonInM - lunchOutM);
  }

  const totalMinutes = morningMinutes + afternoonMinutes;
  const totalHours = totalMinutes / 60;

  let message = "";
  if (!isComplete) {
    message = `Incomplete attendance: missing ${missingScans.join(", ")}.`;
  } else if (hasNegative) {
    message = "Invalid time sequence detected. Please review attendance records.";
  } else if (totalMinutes === 0) {
    message = "No working hours recorded.";
  } else {
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    message = `${h}h ${m}m worked (${totalMinutes} minutes).`;
  }

  return {
    totalMinutes,
    totalHours,
    morningMinutes,
    afternoonMinutes,
    lunchBreakMinutes,
    isComplete,
    missingScans,
    hasNegative,
    message,
  };
}
