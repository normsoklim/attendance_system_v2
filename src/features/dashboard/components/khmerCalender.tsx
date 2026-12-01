// src/features/dashboard/components/khmerCalender.tsx

"use client";

import { Calendar, ChevronLeft, ChevronRight, Moon } from "lucide-react";
import { useState } from "react";
import {
  getKhmerHolidays,
  toKhmerLunarDate,
  toKhmerNumber,
  type KhmerHoliday,
  type KhmerLunarDate,
} from "khmer-chhankitek-calendar";

const khmerWeekdaysShort = ["អា", "ច", "អ", "ព", "ព្រ", "សុ", "ស"];

function toIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function fromIsoDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function khmerMonthYear(date: Date) {
  return new Intl.DateTimeFormat("km-KH-u-ca-buddhist", {
    month: "long",
    year: "numeric",
  }).format(date);
}

function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}

function getHolidayForDate(holidays: KhmerHoliday[], isoDate: string) {
  return holidays.filter((holiday) => holiday.date === isoDate);
}

function isFullMoon(lunar: KhmerLunarDate) {
  return lunar.moonStatus === "កើត" && lunar.moonDay === 15;
}

function isDarkMoon(lunar: KhmerLunarDate) {
  return lunar.moonStatus === "រោច" && lunar.isSilDay && lunar.moonDay >= 14;
}

function MoonPhaseIcon({ lunar, size = 14 }: { lunar: KhmerLunarDate; size?: number }) {
  if (isFullMoon(lunar)) {
    return <Moon size={size} style={{ fill: "currentColor" }} />;
  }
  if (isDarkMoon(lunar)) {
    return <Moon size={size} style={{ opacity: 0.25 }} />;
  }
  return <Moon size={size} style={{ opacity: lunar.isSilDay ? 0.65 : 0.4 }} />;
}

export default function KhmerCalendar() {
  const today = new Date();
  const [current, setCurrent] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState(today);

  const year = current.getFullYear();
  const month = current.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const selectedIso = toIsoDate(selectedDate);
  const selectedLunar = toKhmerLunarDate(selectedIso);
  const weekend = selectedDate.getDay() === 0 || selectedDate.getDay() === 6;

  const holidays = getKhmerHolidays(year);
  const selectedHolidays = getHolidayForDate(holidays, selectedIso);
  const holiday = selectedHolidays[0] || null;

  return (
    <section>
      <header className="page-header">
        <div>
          <p className="eyebrow">Khmer calendar</p>
          <h1 className="page-title" lang="km">{khmerMonthYear(current)}</h1>
          <p className="page-subtitle">Cambodia calendar with weekends, public holidays, ថ្ងៃសីល, and Khmer lunar days.</p>
        </div>
        <div className="toolbar">
          <button className="btn secondary" onClick={() => setCurrent(new Date(year, month - 1, 1))} aria-label="Previous month">
            <ChevronLeft size={18} />
          </button>
          <button className="btn secondary" onClick={() => setCurrent(new Date(year, month + 1, 1))} aria-label="Next month">
            <ChevronRight size={18} />
          </button>
        </div>
      </header>

      <div
        className="responsive-2col"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: "0.8rem",
        }}
      >
        <div className="card" style={{ minWidth: 0 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.6rem", fontSize: "0.65rem", color: "var(--muted)" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: "linear-gradient(135deg, #086444, #0a8a5a)", flexShrink: 0 }} />
              Today
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: "linear-gradient(135deg, #dc2626, #ef4444)", flexShrink: 0 }} />
              Holiday
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
              <Moon size={10} style={{ fill: "currentColor" }} />
              Full moon
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--company)", opacity: 0.25, flexShrink: 0 }} />
              ថ្ងៃសីល
            </span>
          </div>

          <div className="calendar-grid" style={{ marginBottom: "0.35rem" }}>
            {khmerWeekdaysShort.map((day, index) => (
              <span
                key={`${day}-${index}`}
                lang="km"
                style={{
                  textAlign: "center",
                  color: index === 0 ? "var(--academy)" : index === 6 ? "var(--company)" : "var(--muted)",
                  fontSize: "0.82rem",
                  fontWeight: 600,
                }}
              >
                {day}
              </span>
            ))}
          </div>

          <div className="calendar-grid">
            {Array.from({ length: firstDay }).map((_, i) => <span key={`blank-${i}`} />)}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const day = i + 1;
              const date = new Date(year, month, day);
              const isoDate = toIsoDate(date);
              const lunar = toKhmerLunarDate(isoDate);
              const dayHolidays = getHolidayForDate(holidays, isoDate);
              const isHoliday = dayHolidays.length > 0;
              const isSil = lunar.isSilDay;
              const isFull = isFullMoon(lunar);
              const isToday = isSameDay(date, today);
              const isSelected = isSameDay(date, selectedDate);

              return (
                <button
                  key={day}
                  className={`calendar-cell ${date.getDay() === 0 || date.getDay() === 6 ? "weekend" : ""} ${isHoliday ? "holiday" : ""} ${isToday ? "today" : ""} ${isSelected ? "selected" : ""}`}
                  onClick={() => setSelectedDate(date)}
                  style={{ minHeight: "3.2rem", padding: "0.2rem", position: "relative" }}
                >
                  <div>
                    <span className="text-medium" style={{ fontSize: "0.88rem" }}>{toKhmerNumber(day)}</span>
                    <p
                      lang="km"
                      style={{
                        fontSize: "0.68rem",
                        margin: 0,
                        lineHeight: 1.2,
                        color: isSil ? (isToday ? "#fff" : "var(--company)") : "var(--muted-light)",
                        fontWeight: isSil ? 700 : 400,
                      }}
                    >
                      {lunar.moonDayKhmer}{lunar.moonStatus}
                    </p>
                    {isFull && (
                      <Moon size={9} style={{ fill: isToday ? "#fff" : "var(--company)", marginTop: 1 }} />
                    )}
                    {dayHolidays[0] && (
                      <p lang="km" className="muted" style={{ fontSize: "0.62rem", margin: 0, lineHeight: 1.2, color: isToday ? "#fff" : undefined }}>
                        {dayHolidays[0].nameKm}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="card" style={{ minWidth: 0 }}>
          <div className="compact-note" style={{ marginBottom: "0.7rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <Calendar size={14} style={{ color: "var(--company)", flexShrink: 0 }} />
              <p className="item-title">Selected Date</p>
            </div>
            <p className="muted">{selectedLunar.gregorianDateText}</p>

            <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
              <MoonPhaseIcon lunar={selectedLunar} size={14} />
              <span lang="km" style={{ fontSize: "0.88rem", fontWeight: 500, color: "var(--ink-soft)" }}>
                {selectedLunar.moonDayKhmer}{selectedLunar.moonStatus} ខែ{selectedLunar.khmerMonth}
              </span>
            </div>
            <p lang="km" className="muted" style={{ marginTop: "0.35rem" }}>
              {selectedLunar.lunarDateText}
            </p>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.2rem" }}>
              <span className={`pill ${holiday ? "rejected" : weekend ? "pending" : "approved"}`}>
                {holiday ? holiday.nameEn || holiday.nameKm : weekend ? "Weekend" : "Work day"}
              </span>
              {selectedLunar.isSilDay && (
                <span className="pill" lang="km" style={{ background: "#ecfdf5", color: "#047857" }}>
                  ថ្ងៃសីល
                </span>
              )}
              {isFullMoon(selectedLunar) && (
                <span className="pill" lang="km" style={{ background: "#ede9fe", color: "#6d28d9" }}>
                  ពេញបូណ៌មី
                </span>
              )}
              {isDarkMoon(selectedLunar) && (
                <span className="pill" lang="km" style={{ background: "#f1f5f9", color: "#475569" }}>
                  ខែដាច់
                </span>
              )}
            </div>

            {selectedLunar.observanceText && (
              <p lang="km" className="muted" style={{ marginTop: "0.45rem" }}>
                {selectedLunar.observanceText}
              </p>
            )}
          </div>

          <h2 className="section-title">Public Holidays & Lunar Events</h2>
          <div className="holiday-list" style={{ maxHeight: "28rem", overflowY: "auto" }}>
            {holidays.map((item) => {
              const holidayDate = fromIsoDate(item.date);
              const isCurrentMonth = holidayDate.getMonth() === month;
              const isPast = holidayDate < new Date(today.getFullYear(), today.getMonth(), today.getDate());
              return (
                <div
                  key={`${item.date}-${item.nameKm}`}
                  className="holiday-row"
                  onClick={() => {
                    setSelectedDate(holidayDate);
                    if (holidayDate.getMonth() !== month) {
                      setCurrent(new Date(holidayDate.getFullYear(), holidayDate.getMonth(), 1));
                    }
                  }}
                  style={{
                    padding: "0.55rem",
                    opacity: isPast ? 0.55 : 1,
                    background: isCurrentMonth && !isPast ? "var(--soft)" : undefined,
                    cursor: "pointer",
                  }}
                >
                  <span className="schedule-time" style={{ fontSize: "0.72rem", whiteSpace: "nowrap" }}>
                    {toKhmerNumber(holidayDate.getDate())}/{toKhmerNumber(holidayDate.getMonth() + 1)}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", flexWrap: "wrap" }}>
                      <p lang="km" className="item-title" style={{ fontSize: "0.92rem" }}>{item.nameKm}</p>
                      {item.type !== "public" && (
                        <span style={{ fontSize: "0.62rem", padding: "2px 6px", borderRadius: "6px", background: "#ede9fe", color: "#6d28d9", fontWeight: 600, whiteSpace: "nowrap" }}>
                          {item.type}
                        </span>
                      )}
                    </div>
                    <p className="muted" style={{ fontSize: "0.78rem" }}>{item.nameEn || item.type}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <style>{`
        @media (max-width: 640px) {
          .responsive-2col {
            grid-template-columns: 1fr !important;
          }
        }
      `}</style>
    </section>
  );
}
