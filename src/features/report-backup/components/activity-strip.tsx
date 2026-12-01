// src/features/report-backup/components/activity-strip.tsx
// A row of small squares: filled = a report was sent that day.

"use client";

import { useLanguage } from "@/app/lib/language-context";
import { formatShortDate, isWeekend } from "../utils/dates";

export default function ActivityStrip({
  days,
  reportedDates,
  label,
}: {
  days: string[];
  reportedDates: ReadonlySet<string>;
  label: string;
}) {
  const { language } = useLanguage();
  const locale = language === "km" ? "km" : "en-US";

  return (
    <div className="rb-strip" role="img" aria-label={label}>
      {days.map((day) => {
        const reported = reportedDates.has(day);
        return (
          <span
            key={day}
            className={`rb-strip-cell${reported ? " is-filled" : ""}${isWeekend(day) ? " is-weekend" : ""}`}
            title={`${formatShortDate(day, locale)}${reported ? " ✓" : ""}`}
          />
        );
      })}
    </div>
  );
}
