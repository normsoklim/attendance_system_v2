// src/features/attendance-corrections/components/attendanceCorrectionPage.tsx

"use client";

import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock, Coffee, Eye, FilePenLine, History, Inbox, Moon, Search, Send, Sun, Sunrise, Timer, X, XCircle } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { dialog } from "@/components/common/dialog-manager";
import type { AttendanceCorrectionRequest, AttendanceSnapshot, SessionUser, StaffMember } from "@/shared/types";
import { useLanguage } from "@/app/lib/language-context";
import { formatDateDisplay, formatDateTimeDisplay } from "@/lib/format/dates";

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Add `days` to a `YYYY-MM-DD` date (timezone-independent, date-only math). */
function addDaysIso(dateIso: string, days: number) {
  const [y, m, d] = dateIso.split("-").map(Number);
  if (!y || !m || !d) return dateIso;
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function formatRecordedTime(value?: string) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(parsed);
}

// Auto-calculate worked minutes from the four corrected time fields, using the
// same clamped windows as the server attendance calculator:
//   Morning  = min(LunchOut, 12:00) - max(MorningIn, 08:00)
//   Afternoon= min(EndOut,   17:00) - max(AfternoonIn, 13:00)
// Lunch (12:00-13:00) is always excluded. Mirrors calculateWorkingHours so the
// preview matches the value the server computes on approval.
//
// A HALF DAY (exactly one complete session, e.g. 08:00-12:00 or 13:00-17:00)
// is a legitimate 4-hour day: it is countable and its requirement is 4h.
function calcCorrectionWorkMinutes(
  morningIn: string,
  lunchOut: string,
  afternoonIn: string,
  endOut: string,
) {
  const MORNING_START = 8 * 60;
  const LUNCH_START = 12 * 60;
  const AFTERNOON_START = 13 * 60;
  const DAY_END = 17 * 60;
  const REQUIRED_WORK_MINUTES = 8 * 60;
  const HALF_DAY_WORK_MINUTES = 4 * 60;
  const toMin = (value: string) => {
    if (!value) return null;
    const match = value.match(/(\d{1,2}):(\d{2})/);
    if (!match) return null;
    const h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  };
  const mi = toMin(morningIn);
  const loRaw = toMin(lunchOut);
  const lo = loRaw === null ? LUNCH_START : loRaw;
  const ai = toMin(afternoonIn);
  const eo = toMin(endOut);
  // Required scans for a complete day (lunch check-out is auto-filled to 12:00).
  const isComplete = mi !== null && ai !== null && eo !== null;
  // Half day: exactly one session has a complete in/out pair and the other
  // session has no times at all. A session that started but never finished is
  // neither complete nor absent, so it is not a half day.
  const morningSessionComplete = mi !== null && loRaw !== null;
  const afternoonSessionComplete = ai !== null && eo !== null;
  const morningSessionStarted = mi !== null || loRaw !== null;
  const afternoonSessionStarted = ai !== null || eo !== null;
  const isHalfDay =
    (morningSessionComplete && !afternoonSessionStarted) ||
    (afternoonSessionComplete && !morningSessionStarted);
  const isCountable = isComplete || isHalfDay;
  const requiredWorkMinutes = isHalfDay ? HALF_DAY_WORK_MINUTES : REQUIRED_WORK_MINUTES;
  let morning = 0;
  let afternoon = 0;
  if (mi !== null) morning = Math.max(0, Math.min(lo, LUNCH_START) - Math.max(mi, MORNING_START));
  if (ai !== null && eo !== null) afternoon = Math.max(0, Math.min(eo, DAY_END) - Math.max(ai, AFTERNOON_START));
  const totalMinutes = isCountable ? morning + afternoon : 0;
  return { totalMinutes, isComplete, isHalfDay, isCountable, requiredWorkMinutes };
}

function formatMinutesHm(minutes: number) {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${m}m`;
}

const CORRECTION_DRAFT_KEY = "ann-attendance-correction-draft";

// Standard daily schedule (see DEFAULT_ATTENDANCE_SCHEDULE / Attendance Rules).
// The "fix attendance time" fields are pre-filled with these so the employee
// corrects from the scheduled times: morning & lunch in the AM, afternoon &
// end out in the PM.
const SCHEDULE_DEFAULTS = {
  morningIn: "08:00",
  lunchOut: "12:00",
  // Afternoon check-in standard is 1:30 PM; anything earlier is the early band.
  afternoonIn: "13:30",
  endOut: "17:00",
} as const;

export default function AttendanceCorrectionPage({
  snapshot,
  onRefresh,
  currentUser,
}: {
  snapshot: AttendanceSnapshot;
  onRefresh: () => Promise<void>;
  currentUser: SessionUser | null;
}) {
  const isBoss = currentUser?.role === "boss";
  const isHR = currentUser?.role === "hr";
  const isAdmin = currentUser?.role === "admin";
  const isSuperAdmin = currentUser?.role === "super_admin";
  // Boss, HR, admin and super admin can approve/reject correction requests.
  // Everyone (including these roles) may also submit their own correction requests.
  const canReview = isBoss || isHR || isAdmin || isSuperAdmin;
  // Super admin / admin / HR / boss may also select or search for another
  // user and submit a check-in/out correction on that user's behalf.
  const canAssignForOthers = canReview;
  const userStaffId = currentUser?.staffId || currentUser?.id || "";
  const { t } = useLanguage();
  const statusLabel = (status: string) =>
    status === "pending" ? t("corr.pending")
      : status === "approved" ? t("corr.approved")
        : status === "rejected" ? t("corr.rejected")
          : status;

  const [busy, setBusy] = useState(false);
  // Synchronous lock so a rapid double-click / Enter cannot fire two POSTs
  // (setBusy is async, so the disabled button alone is not enough).
  const submittingRef = useRef(false);
  // The correction currently being approved/rejected, so its button can show
  // a spinner while the PATCH is in flight.
  const [reviewingCorrection, setReviewingCorrection] = useState<{ id: string; status: "approved" | "rejected" } | null>(null);
  const reviewingRef = useRef(false);
  // Set when an in-progress draft is restored on mount so the date-driven
  // pre-fill below does not overwrite the draft values.
  const draftRestoredRef = useRef(false);
  const [correctionKind, setCorrectionKind] = useState<"time" | "event">("time");
  const [eventHalfDay, setEventHalfDay] = useState(false);
  const [correctionDate, setCorrectionDate] = useState(todayIso());
  const [correctionMorningIn, setCorrectionMorningIn] = useState<string>(SCHEDULE_DEFAULTS.morningIn);
  const [correctionLunchOut, setCorrectionLunchOut] = useState<string>(SCHEDULE_DEFAULTS.lunchOut);
  const [correctionAfternoonIn, setCorrectionAfternoonIn] = useState<string>(SCHEDULE_DEFAULTS.afternoonIn);
  const [correctionEndOut, setCorrectionEndOut] = useState<string>(SCHEDULE_DEFAULTS.endOut);
  // For a half-day join-event request the employee picks which half they attend
  // (mirrors the permission flow's morning/afternoon session).
  const [correctionHalfDaySession, setCorrectionHalfDaySession] = useState<"" | "morning" | "afternoon">("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [reviewHistoryPage, setReviewHistoryPage] = useState(1);
  const [reviewQuery, setReviewQuery] = useState("");
  // User whose check-in/out times are being corrected. Defaults to the
  // signed-in user; super admin / admin / HR / boss can search + select
  // any other user and correct on their behalf.
  const [targetStaffId, setTargetStaffId] = useState("");
  const [targetSearch, setTargetSearch] = useState("");
  const [targetListOpen, setTargetListOpen] = useState(false);
  const [targetHighlight, setTargetHighlight] = useState(0);
  const targetInputRef = useRef<HTMLInputElement>(null);
  // Full user list (incl. boss/admin/super_admin, which the attendance
  // snapshot staff list excludes) fetched from /api/v1/staff for the picker.
  const [allUsers, setAllUsers] = useState<StaffMember[]>([]);

  useEffect(() => {
    if (!canAssignForOthers) return;
    let cancelled = false;
    fetch("/api/v1/staff", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (!cancelled && Array.isArray(payload?.staff)) setAllUsers(payload.staff);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [canAssignForOthers]);

  const corrections = snapshot.corrections || [];
  // Header summary counts (display only — mirrors the Permission screen:
  // reviewers see every request, everyone else only their own).
  const summaryCorrections = canReview
    ? corrections
    : corrections.filter((request) => request.staffId === userStaffId);
  const pendingCount = summaryCorrections.filter((r) => r.status === "pending").length;
  const approvedCount = summaryCorrections.filter((r) => r.status === "approved").length;
  const rejectedCount = summaryCorrections.filter((r) => r.status === "rejected").length;
  // Auto-calculated working hours for the "fix attendance time" preview.
  const correctionWork = calcCorrectionWorkMinutes(
    correctionMorningIn,
    correctionLunchOut,
    correctionAfternoonIn,
    correctionEndOut,
  );
  // Users a privileged role may assign a correction to: everyone with an
  // assigned role who has not permanently left the company. Prefer the full
  // /api/v1/staff list (includes boss/admin/super_admin, which the snapshot
  // staff list excludes); fall back to the snapshot list until it loads.
  const assignableSource = allUsers.length > 0 ? allUsers : snapshot.staff || [];
  const assignableStaff = assignableSource.filter(
    (member) =>
      member.id &&
      member.appRole !== "not_yet_role" &&
      !["resigned", "terminated", "retired"].includes(member.employmentStatus || ""),
  );
  const effectiveTargetStaffId = canAssignForOthers
    ? targetStaffId || userStaffId
    : userStaffId;
  const targetStaff =
    assignableStaff.find((member) => member.id === effectiveTargetStaffId) ||
    (snapshot.staff || []).find((member) => member.id === effectiveTargetStaffId);
  const isOnBehalf =
    canAssignForOthers &&
    !!effectiveTargetStaffId &&
    effectiveTargetStaffId !== userStaffId;
  const targetSearchQuery = targetSearch.trim().toLowerCase();
  const filteredAssignableStaff = assignableStaff.filter((member) => {
    if (!targetSearchQuery) return true;
    return [member.name, member.department, member.role, member.appRole, member.email]
      .join(" ")
      .toLowerCase()
      .includes(targetSearchQuery);
  });
  const clampedHighlight =
    filteredAssignableStaff.length === 0
      ? 0
      : Math.min(targetHighlight, filteredAssignableStaff.length - 1);
  function selectTargetUser(member: StaffMember) {
    setTargetStaffId(member.id);
    setTargetSearch(member.name);
    setTargetListOpen(false);
    setTargetHighlight(0);
  }
  const targetCorrections = corrections
    .filter((request) => request.staffId === effectiveTargetStaffId)
    .slice(0, 8);
  const matchesReviewQuery = (request: AttendanceCorrectionRequest) => {
    const q = reviewQuery.trim().toLowerCase();
    if (!q) return true;
    const staff = snapshot.staff.find((item) => item.id === request.staffId);
    return [
      staff?.name,
      request.date,
      formatDateDisplay(request.date),
      request.reason,
      statusLabel(request.status),
    ]
      .join(" ")
      .toLowerCase()
      .includes(q);
  };
  const pendingCorrections = corrections.filter(
    (request) => request.status === "pending" && matchesReviewQuery(request),
  );
  const reviewedCorrections = corrections.filter(
    (request) => request.status !== "pending" && matchesReviewQuery(request),
  );

  // Pagination for the review history list (10 per page).
  const REVIEW_HISTORY_PAGE_SIZE = 10;
  const reviewHistoryTotalPages = Math.max(
    1,
    Math.ceil(reviewedCorrections.length / REVIEW_HISTORY_PAGE_SIZE)
  );
  const reviewHistoryPageClamped = Math.min(reviewHistoryPage, reviewHistoryTotalPages);
  const paginatedReviewedCorrections = reviewedCorrections.slice(
    (reviewHistoryPageClamped - 1) * REVIEW_HISTORY_PAGE_SIZE,
    reviewHistoryPageClamped * REVIEW_HISTORY_PAGE_SIZE
  );

  useEffect(() => {
    setReviewHistoryPage(1);
  }, [reviewedCorrections.length]);

  useEffect(() => {
    try {
      const rawDraft = window.sessionStorage.getItem(CORRECTION_DRAFT_KEY);
      if (!rawDraft) return;
      const draft = JSON.parse(rawDraft) as {
        date?: string;
        checkIn?: string;
        checkOut?: string;
        morningIn?: string;
        lunchOut?: string;
        afternoonIn?: string;
        endOut?: string;
        reason?: string;
        kind?: "time" | "event";
      };
      if (draft.kind === "event" || draft.reason?.toLowerCase().includes("event")) setCorrectionKind("event");
      if (draft.date) setCorrectionDate(draft.date);
      if (draft.morningIn) setCorrectionMorningIn(draft.morningIn);
      if (draft.lunchOut) setCorrectionLunchOut(draft.lunchOut);
      if (draft.afternoonIn) setCorrectionAfternoonIn(draft.afternoonIn);
      if (draft.endOut) setCorrectionEndOut(draft.endOut);
      if (draft.reason) setCorrectionReason(draft.reason);
      draftRestoredRef.current = true;
      window.sessionStorage.removeItem(CORRECTION_DRAFT_KEY);
    } catch {
      window.sessionStorage.removeItem(CORRECTION_DRAFT_KEY);
    }
  }, []);

  // Default the assigned user to the signed-in user (or the first assignable
  // user when the signed-in privileged account has no staff entry).
  useEffect(() => {
    if (!canAssignForOthers || targetStaffId || assignableStaff.length === 0) return;
    setTargetStaffId(
      assignableStaff.some((member) => member.id === userStaffId)
        ? userStaffId
        : assignableStaff[0].id,
    );
    // assignableStaff is derived from snapshot.staff; re-run when it loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canAssignForOthers, targetStaffId, userStaffId, snapshot.staff, allUsers]);

  // When the date picker changes (and on first load), pre-fill the "fix
  // attendance time" fields from that day's actual check-in/out record so the
  // employee corrects from the real recorded times instead of the schedule
  // defaults. Picking a date with no record resets the fields to the defaults.
  useEffect(() => {
    // Preserve values restored from an in-progress draft on mount.
    if (draftRestoredRef.current) {
      draftRestoredRef.current = false;
      return;
    }
    if (!effectiveTargetStaffId) return;
    const record = (snapshot?.records || []).find(
      (r) => r.staffId === effectiveTargetStaffId && r.date === correctionDate
    );
    setCorrectionMorningIn(record?.morningIn || record?.checkIn || SCHEDULE_DEFAULTS.morningIn);
    setCorrectionLunchOut(record?.lunchOut || SCHEDULE_DEFAULTS.lunchOut);
    setCorrectionAfternoonIn(record?.afternoonIn || SCHEDULE_DEFAULTS.afternoonIn);
    setCorrectionEndOut(record?.endOut || record?.checkOut || SCHEDULE_DEFAULTS.endOut);
  }, [correctionDate, effectiveTargetStaffId, snapshot]);

  async function submitCorrectionRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!effectiveTargetStaffId) return;
    if (correctionKind === "time" && !correctionMorningIn && !correctionLunchOut && !correctionAfternoonIn && !correctionEndOut) {
      await dialog.show({ icon: "warning", title: t("corr.timeRequired"), text: t("corr.timeRequiredText"), confirmButtonColor: "var(--company)" });
      return;
    }
    // Morning & lunch must be AM; afternoon & end out must be PM.
    if (correctionKind === "time") {
      const isAm = (value: string) => {
        const [h, m] = value.split(":").map(Number);
        return h * 60 + m <= 12 * 60;
      };
      const periodError =
        correctionMorningIn && !isAm(correctionMorningIn) ? t("corr.errMorningAm")
          : correctionLunchOut && !isAm(correctionLunchOut) ? t("corr.errLunchAm")
            : correctionAfternoonIn && isAm(correctionAfternoonIn) ? t("corr.errAfternoonPm")
              : correctionEndOut && isAm(correctionEndOut) ? t("corr.errEndPm")
                : null;
      if (periodError) {
        await dialog.show({ icon: "warning", title: t("corr.timeRequired"), text: periodError, confirmButtonColor: "var(--company)" });
        return;
      }
    }
    if (correctionKind === "event" && eventHalfDay && !correctionHalfDaySession) {
      await dialog.show({ icon: "warning", title: t("corr.sessionRequired"), text: t("perm.errHalfDaySession"), confirmButtonColor: "var(--company)" });
      return;
    }
    if (!correctionReason.trim()) {
      await dialog.show({ icon: "warning", title: t("corr.reasonRequired"), text: t("corr.reasonRequiredText"), confirmButtonColor: "var(--company)" });
      return;
    }

    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    // Show a loading dialog while the correction request is in flight.
    void dialog.show({
      icon: "loading",
      title: t("corr.submitting"),
      showCloseButton: false,
      allowOutsideClick: false,
    });
    try {
      const response = await fetch("/api/v1/attendance-corrections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: effectiveTargetStaffId,
          // Who is submitting: the server only allows correcting another
          // user when this actor is super admin / admin / HR / boss.
          actorId: userStaffId || undefined,
          actorRole: currentUser?.role,
          actorName: currentUser?.name,
          date: correctionDate,
          requestedCheckIn: correctionMorningIn || undefined,
          requestedLunchOut: correctionLunchOut || undefined,
          requestedAfternoonIn: correctionAfternoonIn || undefined,
          requestedCheckOut: correctionEndOut || undefined,
          returnTime: correctionKind === "event" && eventHalfDay ? correctionHalfDaySession || undefined : undefined,
          reason: (() => {
            const base = correctionReason.trim();
            const assignedBy = isOnBehalf && currentUser?.name
              ? ` (${t("corr.assignedBy")} ${currentUser.name} - ${currentUser.role || ""})`
              : "";
            if (correctionKind === "event" && eventHalfDay) {
              const returnDay = correctionHalfDaySession === "afternoon" ? addDaysIso(correctionDate, 1) : correctionDate;
              return `${base} (Return: ${returnDay})${assignedBy}`;
            }
            return `${base}${assignedBy}`;
          })(),
          correctionKind,
          halfDay: correctionKind === "event" ? eventHalfDay : undefined,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        await dialog.show({ icon: "error", title: t("corr.requestFailed"), text: payload.message || t("corr.couldNotSubmit"), confirmButtonColor: "var(--academy)" });
        return;
      }
      setCorrectionMorningIn(SCHEDULE_DEFAULTS.morningIn);
      setCorrectionLunchOut(SCHEDULE_DEFAULTS.lunchOut);
      setCorrectionAfternoonIn(SCHEDULE_DEFAULTS.afternoonIn);
      setCorrectionEndOut(SCHEDULE_DEFAULTS.endOut);
      setCorrectionHalfDaySession("");
      setCorrectionReason("");
      setCorrectionKind("time");
      setEventHalfDay(false);
      await onRefresh();
      await dialog.show({ icon: "success", title: t("corr.requestedTitle"), text: t("corr.requestedText"), confirmButtonColor: "var(--company)", timer: 2500, timerProgressBar: true });
    } finally {
      setBusy(false);
      submittingRef.current = false;
    }
  }

  async function reviewCorrection(id: string, status: "approved" | "rejected") {
    // Synchronous lock so a rapid double-click cannot fire two PATCHes.
    if (reviewingRef.current) return;
    reviewingRef.current = true;
    setBusy(true);
    setReviewingCorrection({ id, status });
    // Show a loading dialog while the approve/reject request is in flight.
    // It is replaced by the success or error dialog once the server responds.
    void dialog.show({
      icon: "loading",
      title: t("corr.updating"),
      showCloseButton: false,
      allowOutsideClick: false,
    });
    try {
      const response = await fetch("/api/v1/attendance-corrections", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          status,
          actorRole: currentUser?.role,
          actorName: currentUser?.name,
          managerComment: reviewNotes[id] || undefined,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        await dialog.show({ icon: "error", title: t("corr.reviewFailed"), text: payload.message || t("corr.couldNotUpdate"), confirmButtonColor: "var(--academy)" });
        return;
      }
      setReviewNotes((prev) => ({ ...prev, [id]: "" }));
      try {
        await onRefresh();
      } catch {
        // A refresh failure must not hide the success confirmation.
      }
      await dialog.show({
        icon: "success",
        title: status === "approved" ? t("corr.approvedTitle") : t("corr.rejectedTitle"),
        text: status === "approved" ? t("corr.approvedText") : t("corr.rejectedText"),
        confirmButtonColor: "var(--company)",
        timer: 2400,
        timerProgressBar: true,
      });
    } catch (err) {
      await dialog.show({
        icon: "error",
        title: t("corr.reviewFailed"),
        text: err instanceof Error ? err.message : t("corr.couldNotUpdate"),
        confirmButtonColor: "var(--academy)",
      });
    } finally {
      setBusy(false);
      reviewingRef.current = false;
      setReviewingCorrection(null);
    }
  }

  function escapeHtml(value: string) {
    return String(value).replace(/[&<>"]/g, (char) => {
      switch (char) {
        case "&": return String.fromCharCode(38) + "amp;";
        case "<": return String.fromCharCode(38) + "lt;";
        case ">": return String.fromCharCode(38) + "gt;";
        case '"': return String.fromCharCode(38) + "quot;";
        default: return char;
      }
    });
  }

  async function showCorrectionDetail(request: AttendanceCorrectionRequest) {
    const staff = snapshot.staff.find((item) => item.id === request.staffId);
    const timeRows = [
      { label: t("corr.morningIn"), value: request.requestedCheckIn },
      { label: t("corr.lunchOut"), value: request.requestedLunchOut },
      { label: t("corr.afternoonIn"), value: request.requestedAfternoonIn },
      { label: t("corr.endOut"), value: request.requestedCheckOut },
      { label: t("corr.returnTimeLabel"), value: request.returnTime === "morning" ? t("perm.morning") : request.returnTime === "afternoon" ? t("perm.afternoon") : request.returnTime },
    ]
      .map((row) => `<div style="display:flex;justify-content:space-between;gap:16px;padding:4px 0;"><span>${escapeHtml(row.label)}</span><b>${escapeHtml(row.value || "-")}</b></div>`)
      .join("");

    const html = `
      <div style="text-align:left;font-size:0.9rem;line-height:1.55;color:var(--ink);">
        <div style="display:flex;justify-content:space-between;gap:16px;padding:6px 0;border-bottom:1px solid var(--line-light);"><span style="color:var(--muted);">${escapeHtml(t("corr.staff"))}</span><b>${escapeHtml(staff?.name || t("corr.unknown"))}</b></div>
        <div style="display:flex;justify-content:space-between;gap:16px;padding:6px 0;border-bottom:1px solid var(--line-light);"><span style="color:var(--muted);">${escapeHtml(t("corr.date"))}</span><b>${escapeHtml(formatDateDisplay(request.date))}</b></div>
        <div style="display:flex;justify-content:space-between;gap:16px;padding:6px 0;border-bottom:1px solid var(--line-light);"><span style="color:var(--muted);">${escapeHtml(t("corr.status"))}</span><b>${escapeHtml(statusLabel(request.status))}</b></div>
        <div style="padding:10px 0 2px;">${timeRows}</div>
        <div style="margin-top:10px;padding:10px 12px;border:1px solid var(--line-light);border-radius:12px;background:var(--surface-2);"><div style="color:var(--muted);font-size:0.72rem;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:4px;">${escapeHtml(t("corr.reason"))}</div><div>${escapeHtml(request.reason)}</div></div>
        ${request.reviewedBy ? `<div style="display:flex;justify-content:space-between;gap:16px;padding:6px 0;"><span style="color:var(--muted);">${escapeHtml(t("corr.reviewer"))}</span><b>${escapeHtml(request.reviewedBy)}</b></div>` : ""}
        ${request.reviewedAt ? `<div style="display:flex;justify-content:space-between;gap:16px;padding:6px 0;"><span style="color:var(--muted);">${escapeHtml(t("corr.reviewedAt"))}</span><b>${escapeHtml(formatDateTimeDisplay(request.reviewedAt))}</b></div>` : ""}
        ${request.managerComment ? `<div style="margin-top:8px;padding:10px 12px;border:1px solid var(--line-light);border-radius:12px;background:var(--company-subtle);"><div style="color:var(--muted);font-size:0.72rem;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:4px;">${escapeHtml(t("corr.commentLabel"))}</div><div>${escapeHtml(request.managerComment)}</div></div>` : ""}
      </div>`;

    await dialog.show({
      icon: request.status === "approved" ? "success" : request.status === "rejected" ? "error" : "info",
      title: t("corr.detailTitle"),
      html,
      confirmButtonColor: "var(--company)",
      width: 460,
    });
  }

  function renderRequestPanel() {
    if (!effectiveTargetStaffId) return null;
    const ownRecord = (snapshot.records || []).find(
      (record) => record.staffId === effectiveTargetStaffId && record.date === correctionDate
    );
    const recordedTimes = [
      { icon: <Sunrise size={15} aria-hidden="true" />, label: t("corr.morningIn"), value: ownRecord?.morningIn || ownRecord?.checkIn },
      { icon: <Coffee size={15} aria-hidden="true" />, label: t("corr.lunchOut"), value: ownRecord?.lunchOut },
      { icon: <Sun size={15} aria-hidden="true" />, label: t("corr.afternoonIn"), value: ownRecord?.afternoonIn },
      { icon: <Moon size={15} aria-hidden="true" />, label: t("corr.endOut"), value: ownRecord?.endOut || ownRecord?.checkOut },
    ];
    return (
      <div className="att-card corr-request-card">
        <div className="att-card-header corr-card-head">
          <span className="corr-head-icon" aria-hidden="true"><FilePenLine size={18} /></span>
          <div className="corr-head-copy">
            <h2 className="att-card-title">{t("corr.requestTitle")}</h2>
            <p className="corr-head-sub">{canReview ? t("corr.subReview") : t("corr.subRequest")}</p>
          </div>
        </div>
        <form className="correction-form" onSubmit={submitCorrectionRequest}>
          {canAssignForOthers && (
            <div className="field corr-assign-field">
              <label htmlFor="correction-target-search">{t("corr.assignUser")}</label>
              <div className="corr-assign-wrap">
                <div className="corr-assign-search">
                  <Search size={16} aria-hidden="true" />
                  <input
                    ref={targetInputRef}
                    id="correction-target-search"
                    type="text"
                    role="combobox"
                    aria-expanded={targetListOpen}
                    aria-controls="correction-target-list"
                    aria-activedescendant={
                      targetListOpen && filteredAssignableStaff[clampedHighlight]
                        ? `correction-target-option-${filteredAssignableStaff[clampedHighlight].id}`
                        : undefined
                    }
                    autoComplete="off"
                    value={targetSearch}
                    onChange={(e) => {
                      setTargetSearch(e.target.value);
                      setTargetHighlight(0);
                      setTargetListOpen(true);
                    }}
                    onFocus={() => setTargetListOpen(true)}
                    onBlur={() => setTargetListOpen(false)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setTargetListOpen(true);
                        setTargetHighlight((prev) =>
                          filteredAssignableStaff.length === 0
                            ? 0
                            : Math.min(prev + 1, filteredAssignableStaff.length - 1),
                        );
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setTargetHighlight((prev) => Math.max(prev - 1, 0));
                      } else if (e.key === "Enter") {
                        // Pick the highlighted/first match instead of submitting the form.
                        e.preventDefault();
                        const pick = filteredAssignableStaff[clampedHighlight];
                        if (pick) selectTargetUser(pick);
                      } else if (e.key === "Escape") {
                        setTargetListOpen(false);
                      }
                    }}
                    placeholder={t("corr.searchUser")}
                    aria-label={t("corr.searchUser")}
                  />
                  {targetSearch && (
                    <button
                      type="button"
                      className="corr-assign-clear"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setTargetSearch("");
                        setTargetHighlight(0);
                        setTargetListOpen(true);
                        targetInputRef.current?.focus();
                      }}
                      aria-label={t("activity.searchClear")}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                {targetListOpen && (
                  <ul className="corr-assign-list" id="correction-target-list" role="listbox">
                    {filteredAssignableStaff.length === 0 ? (
                      <li className="corr-assign-empty">{t("corr.noUserMatch")}</li>
                    ) : (
                      filteredAssignableStaff.map((member, index) => (
                        <li key={member.id}>
                          <button
                            type="button"
                            id={`correction-target-option-${member.id}`}
                            role="option"
                            aria-selected={member.id === effectiveTargetStaffId}
                            className={`corr-assign-option${index === clampedHighlight ? " is-highlighted" : ""}${member.id === effectiveTargetStaffId ? " is-selected" : ""}`}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              selectTargetUser(member);
                            }}
                            onMouseEnter={() => setTargetHighlight(index)}
                          >
                            <span className="corr-assign-avatar" aria-hidden="true">
                              {member.name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join("").toUpperCase() || "?"}
                            </span>
                            <span className="corr-assign-option-copy">
                              <span className="corr-assign-option-name">
                                {member.name}
                                {member.id === userStaffId ? ` (${t("corr.you")})` : ""}
                              </span>
                              <span className="corr-assign-option-meta">
                                {[member.department, member.role].filter(Boolean).join(" · ")}
                              </span>
                            </span>
                            {member.id === effectiveTargetStaffId && <Check size={16} aria-hidden="true" />}
                          </button>
                        </li>
                      ))
                    )}
                  </ul>
                )}
              </div>
              {isOnBehalf && targetStaff && (
                <p className="corr-assign-note">
                  {t("corr.correctingFor")} <b>{targetStaff.name}</b>
                  {targetStaff.department ? ` — ${targetStaff.department}` : ""}
                </p>
              )}
            </div>
          )}
          <div className="field corr-kind-field">
            <span className="corr-field-label" id="correction-kind-label">{t("corr.kind")}</span>
            <div className="corr-seg" role="group" aria-labelledby="correction-kind-label">
              <button type="button" className={`corr-seg-btn${correctionKind === "time" ? " is-active" : ""}`} aria-pressed={correctionKind === "time"} onClick={() => setCorrectionKind("time")}>
                <Clock size={15} aria-hidden="true" />{t("corr.kindTime")}
              </button>
              <button type="button" className={`corr-seg-btn${correctionKind === "event" ? " is-active" : ""}`} aria-pressed={correctionKind === "event"} onClick={() => setCorrectionKind("event")}>
                <CalendarDays size={15} aria-hidden="true" />{t("corr.kindEvent")}
              </button>
            </div>
          </div>
          <div className="field corr-date-field">
            <label htmlFor="correction-date">{t("corr.date")}</label>
            <input id="correction-date" type="date" value={correctionDate} onChange={(e) => setCorrectionDate(e.target.value)} />
          </div>
          <div className="corr-recorded">
            <div className="corr-recorded-head"><Clock size={13} aria-hidden="true" />{t("corr.originalTimes")}</div>
            {ownRecord ? (
              <div className="corr-recorded-grid">
                {recordedTimes.map((row) => (
                  <div className="corr-recorded-item" key={row.label}>
                    <span className="corr-recorded-label"><span className="corr-recorded-icon" aria-hidden="true">{row.icon}</span>{row.label}</span>
                    <b className="corr-recorded-value">{formatRecordedTime(row.value)}</b>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted corr-recorded-empty">{t("corr.noRecord")}</p>
            )}
          </div>
          {correctionKind === "event" && (
            <div className="field corr-event-field">
              <span className="corr-field-label" id="correction-event-duration-label">{t("corr.eventDuration")}</span>
              <div className="corr-seg" role="group" aria-labelledby="correction-event-duration-label">
                <button type="button" className={`corr-seg-btn${!eventHalfDay ? " is-active" : ""}`} aria-pressed={!eventHalfDay} onClick={() => setEventHalfDay(false)}>{t("corr.eventFullDay")}</button>
                <button type="button" className={`corr-seg-btn${eventHalfDay ? " is-active" : ""}`} aria-pressed={eventHalfDay} onClick={() => setEventHalfDay(true)}>{t("corr.eventHalfDay")}</button>
              </div>
            </div>
          )}
          {correctionKind === "event" && eventHalfDay && (
            <div className="field corr-event-field">
              <span className="corr-field-label" id="correction-half-day-session-label">{t("perm.halfDaySession")}</span>
              <div className="corr-seg" role="group" aria-labelledby="correction-half-day-session-label">
                <button type="button" className={`corr-seg-btn${correctionHalfDaySession === "morning" ? " is-active" : ""}`} aria-pressed={correctionHalfDaySession === "morning"} onClick={() => setCorrectionHalfDaySession("morning")}>
                  <Sunrise size={15} aria-hidden="true" />{t("perm.morning")}
                </button>
                <button type="button" className={`corr-seg-btn${correctionHalfDaySession === "afternoon" ? " is-active" : ""}`} aria-pressed={correctionHalfDaySession === "afternoon"} onClick={() => setCorrectionHalfDaySession("afternoon")}>
                  <Sun size={15} aria-hidden="true" />{t("perm.afternoon")}
                </button>
              </div>
              <p className="corr-field-hint">{t("corr.returnTimeHint")}</p>
            </div>
          )}
          {correctionKind === "event" && eventHalfDay && (
            <div className="field corr-event-field">
              <label htmlFor="correction-return-day">{t("perm.returnDateField")}</label>
              <input
                id="correction-return-day"
                type="date"
                value={correctionHalfDaySession === "afternoon" ? addDaysIso(correctionDate, 1) : correctionDate}
                readOnly
              />
              <p className="corr-field-hint">{t("perm.autoCalculated")}</p>
            </div>
          )}
          {correctionKind === "time" && (
            <div className="corr-time-grid">
              <div className="field">
                <label htmlFor="correction-morning-in">{t("corr.morningIn")}</label>
                <input
                  id="correction-morning-in"
                  type="time"
                  value={correctionMorningIn}
                  onChange={(e) => setCorrectionMorningIn(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="correction-lunch-out">{t("corr.lunchOut")}</label>
                <input
                  id="correction-lunch-out"
                  type="time"
                  value={correctionLunchOut}
                  onChange={(e) => setCorrectionLunchOut(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="correction-afternoon-in">{t("corr.afternoonIn")}</label>
                <input
                  id="correction-afternoon-in"
                  type="time"
                  value={correctionAfternoonIn}
                  onChange={(e) => setCorrectionAfternoonIn(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="correction-end-out">{t("corr.endOut")}</label>
                <input
                  id="correction-end-out"
                  type="time"
                  value={correctionEndOut}
                  onChange={(e) => setCorrectionEndOut(e.target.value)}
                />
              </div>
            </div>
          )}
          {correctionKind === "time" && (
            <div className="corr-workhours" aria-live="polite">
              <span className="corr-workhours-icon" aria-hidden="true"><Timer size={16} /></span>
              <span className="corr-workhours-label">{t("corr.workingHours")}</span>
              {correctionWork.isCountable ? (
                <strong className="corr-workhours-value">
                  {formatMinutesHm(correctionWork.totalMinutes)}
                </strong>
              ) : (
                <span className="corr-workhours-hint">{t("corr.workingHoursHint")}</span>
              )}
            </div>
          )}
          <div className="field correction-reason">
            <label htmlFor="correction-reason">{t("corr.reason")}</label>
            <textarea
              id="correction-reason"
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
              placeholder={correctionKind === "event" ? t("corr.phEvent") : t("corr.phTime")}
              rows={3}
            />
          </div>
          {correctionKind === "event" && (
            <p className="corr-note">{t("corr.eventNote")}</p>
          )}
          <button className="btn corr-submit-btn" type="submit" disabled={busy}>
            {busy ? <span className="dept-btn-spinner" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
            {busy ? t("corr.submitting") : t("corr.submit")}
          </button>
        </form>
        {targetCorrections.length > 0 && (
          <div className="correction-history">
            {targetCorrections.map((request) => (
              <button
                type="button"
                className="correction-history-item correction-history-item--clickable"
                key={request.id}
                onClick={() => showCorrectionDetail(request)}
                aria-label={`${t("corr.viewDetail")} ${formatDateDisplay(request.date)}`}
                title={t("corr.viewDetail")}
              >
                <span className={`pill ${request.status}`}>{statusLabel(request.status)}</span>
                <span>{formatDateDisplay(request.date)}</span>
                <span className="correction-history-item-times">
                  {[request.requestedCheckIn, request.requestedLunchOut, request.requestedAfternoonIn, request.requestedCheckOut]
                    .map((value) => value || "-")
                    .join(" / ")}
                </span>
                <Eye size={16} className="correction-history-item-eye" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  function renderReviewPanel() {
    if (!canReview) return null;
    return (
      <>
        <div className="att-card correction-search-card" style={{ gridColumn: "1 / -1" }}>
          <div className="dept-search">
            <Search size={16} />
            <input
              type="search"
              value={reviewQuery}
              onChange={(e) => setReviewQuery(e.target.value)}
              placeholder={t("activity.searchPlaceholder")}
              aria-label={t("activity.searchPlaceholder")}
            />
            {reviewQuery && (
              <button
                type="button"
                className="dept-search-clear"
                onClick={() => setReviewQuery("")}
                aria-label={t("activity.searchClear")}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        <div className="att-card correction-review-card">
          <div className="att-card-header corr-card-head">
            <span className="corr-head-icon" aria-hidden="true"><Inbox size={18} /></span>
            <div className="corr-head-copy">
              <h2 className="att-card-title">{t("corr.reviewTitle")}</h2>
            </div>
            <span className="att-card-count corr-count-badge">{pendingCorrections.length}</span>
          </div>
          {pendingCorrections.length === 0 ? (
            <div className="corr-empty"><span className="corr-empty-icon" aria-hidden="true"><Inbox size={20} /></span><p>{t("corr.noPending")}</p></div>
          ) : (
            <div className="correction-review-list">
              <div className="correction-review-head" aria-hidden="true">
                <span>{t("corr.staff")}</span>
                <span>{t("corr.date")}</span>
                <span>{t("corr.morningInShort")}</span>
                <span>{t("corr.lunchOut")}</span>
                <span>{t("corr.afternoonIn")}</span>
                <span>{t("corr.endOutShort")}</span>
                <span>{t("corr.reason")}</span>
                <span>{t("corr.review")}</span>
              </div>
              {pendingCorrections.map((request) => {
                const staff = snapshot.staff.find((item) => item.id === request.staffId);
                return (
                  <article className="correction-review-row" key={request.id}>
                    <div className="correction-review-field corr-staff-field">
                      <span className="correction-review-label">{t("corr.staff")}</span>
                      <span className="corr-staff-cell">
                        <span className="corr-avatar" aria-hidden="true">{(staff?.name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join("").toUpperCase() || "?"}</span>
                        <span className="corr-staff-name">{staff?.name || t("corr.unknown")}</span>
                        <button
                          type="button"
                          className="corr-assign-btn"
                          onClick={() => {
                            setTargetStaffId(request.staffId);
                            setTargetSearch(staff?.name || "");
                            setCorrectionDate(request.date);
                            document.querySelector(".corr-request-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
                          }}
                          aria-label={`${t("corr.correctForUser")} ${staff?.name || ""}`}
                          title={t("corr.correctForUser")}
                        >
                          <FilePenLine size={14} aria-hidden="true" />
                        </button>
                      </span>
                    </div>
                    <div className="correction-review-field">
                      <span className="correction-review-label">{t("corr.date")}</span>
                      <span>{formatDateDisplay(request.date)}</span>
                    </div>
                    <div className="correction-review-field">
                      <span className="correction-review-label">{t("corr.morningInShort")}</span>
                      <span>{request.requestedCheckIn || "-"}</span>
                    </div>
                    <div className="correction-review-field">
                      <span className="correction-review-label">{t("corr.lunchOut")}</span>
                      <span>{request.requestedLunchOut || "-"}</span>
                    </div>
                    <div className="correction-review-field">
                      <span className="correction-review-label">{t("corr.afternoonIn")}</span>
                      <span>{request.requestedAfternoonIn || "-"}</span>
                    </div>
                    <div className="correction-review-field">
                      <span className="correction-review-label">{t("corr.endOutShort")}</span>
                      <span>{request.requestedCheckOut || "-"}</span>
                    </div>
                    <div className="correction-review-field correction-review-reason">
                      <span className="correction-review-label">{t("corr.reason")}</span>
                      <span>{request.reason}</span>
                    </div>
                    <div className="correction-review-actions">
                      <input
                        value={reviewNotes[request.id] || ""}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [request.id]: e.target.value }))}
                        placeholder={t("corr.comment")}
                      />
                      <button
                        className="btn correction-icon-btn corr-approve-btn"
                        type="button"
                        disabled={busy}
                        aria-busy={reviewingCorrection?.id === request.id && reviewingCorrection?.status === "approved"}
                        onClick={() => reviewCorrection(request.id, "approved")}
                        aria-label={`${t("corr.approve")} ${staff?.name || t("corr.staff")}`}
                        title={t("corr.approve")}
                      >
                        {reviewingCorrection?.id === request.id && reviewingCorrection?.status === "approved" ? <span className="dept-btn-spinner" aria-hidden="true" /> : <Check size={18} />}
                      </button>
                      <button
                        className="btn danger correction-icon-btn corr-reject-btn"
                        type="button"
                        disabled={busy}
                        aria-busy={reviewingCorrection?.id === request.id && reviewingCorrection?.status === "rejected"}
                        onClick={() => reviewCorrection(request.id, "rejected")}
                        aria-label={`${t("corr.reject")} ${staff?.name || t("corr.staff")}`}
                        title={t("corr.reject")}
                      >
                        {reviewingCorrection?.id === request.id && reviewingCorrection?.status === "rejected" ? <span className="dept-btn-spinner" aria-hidden="true" /> : <XCircle size={18} />}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <div className="att-card correction-review-card">
          <div className="att-card-header corr-card-head">
            <span className="corr-head-icon" aria-hidden="true"><History size={18} /></span>
            <div className="corr-head-copy">
              <h2 className="att-card-title">{t("corr.reviewHistory")}</h2>
            </div>
            <span className="att-card-count corr-count-badge">{reviewedCorrections.length}</span>
          </div>
          {reviewedCorrections.length === 0 ? (
            <div className="corr-empty"><span className="corr-empty-icon" aria-hidden="true"><History size={20} /></span><p>{t("corr.noReviewed")}</p></div>
          ) : (
            <div className="correction-history-list">
              {paginatedReviewedCorrections.map((request) => {
              const staff = snapshot.staff.find((item) => item.id === request.staffId);
              return (
                <article className="correction-history-card" key={request.id}>
                  <div>
                    <p className="item-title">{staff?.name || t("corr.unknown")} - {formatDateDisplay(request.date)}</p>
                    <p className="muted">{request.reason}</p>
                  </div>
                  <div className="correction-history-meta">
                    <span className={`pill ${request.status}`}>{statusLabel(request.status)}</span>
                    <span>
                      {[request.requestedCheckIn, request.requestedLunchOut, request.requestedAfternoonIn, request.requestedCheckOut]
                        .map((value) => value || "-")
                        .join(" / ")}
                    </span>
                    <span>{request.reviewedBy || t("corr.reviewer")}</span>
                    <button
                      type="button"
                      className="btn correction-icon-btn"
                      onClick={() => showCorrectionDetail(request)}
                      aria-label={`${t("corr.viewDetail")} ${staff?.name || t("corr.staff")}`}
                      title={t("corr.viewDetail")}
                    >
                      <Eye size={18} />
                    </button>
                  </div>
                  {request.managerComment && <p className="muted">{t("corr.commentLabel")} {request.managerComment}</p>}
                </article>
              );
            })}
          </div>
        )}

        {reviewHistoryTotalPages > 1 && (
          <div className="corr-history-pagination">
            <button
              type="button"
              className="corr-history-page-btn"
              onClick={() => setReviewHistoryPage((page) => Math.max(1, page - 1))}
              disabled={reviewHistoryPageClamped === 1}
              aria-label={t("hist.previousPage")}
              title={t("hist.previousPage")}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <span className="corr-history-page-status">
              {t("dash.page")} <strong>{reviewHistoryPageClamped}</strong> {t("dash.of")} {reviewHistoryTotalPages}
            </span>
            <button
              type="button"
              className="corr-history-page-btn"
              onClick={() => setReviewHistoryPage((page) => Math.min(reviewHistoryTotalPages, page + 1))}
              disabled={reviewHistoryPageClamped === reviewHistoryTotalPages}
              aria-label={t("hist.nextPage")}
              title={t("hist.nextPage")}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </>
  );
}

  function renderSummaryChips() {
    const chips: Array<{ label: string; value: number; statusClass: string }> = [
      { label: t("perm.totalRequests"), value: summaryCorrections.length, statusClass: "total" },
      { label: statusLabel("pending"), value: pendingCount, statusClass: "pending" },
      { label: statusLabel("approved"), value: approvedCount, statusClass: "approved" },
      { label: statusLabel("rejected"), value: rejectedCount, statusClass: "rejected" },
    ];
    return (
      <div className="corr-summary" aria-label={t("corr.status")}>
        {chips.map((chip) => (
          <span key={chip.statusClass} className={`corr-summary-chip corr-summary-chip--${chip.statusClass}`}>
            <span className="corr-summary-dot" aria-hidden="true" />
            <span className="corr-summary-label">{chip.label}</span>
            <strong className="corr-summary-value">{chip.value}</strong>
          </span>
        ))}
      </div>
    );
  }

  return (
    <section className="attendance-page corr-page">
      <header className="att-header corr-header">
        <div className="att-header-content corr-header-copy">
          <div className="att-header-badge">
            <FilePenLine size={16} />
            <span>{t("corr.badge")}</span>
          </div>
          <h1 className="att-header-title">{t("corr.title")}</h1>
          <p className="att-header-sub">
            {canReview ? t("corr.subReview") : t("corr.subRequest")}
          </p>
        </div>
        {renderSummaryChips()}
      </header>

      <div className="att-main">
        {renderRequestPanel()}
        {renderReviewPanel()}
      </div>
    </section>
  );
}
