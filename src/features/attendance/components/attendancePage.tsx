// src/features/attendance/components/attendancePage.tsx

"use client";

import { Volume2, Clock, QrCode, CheckCircle2, Camera, ImageUp, X, Monitor, CalendarDays, Users, ScanFace, LogOut, Download } from "lucide-react";
import Image from "next/image";
import jsQR from "jsqr";
import QRCode from "qrcode";
import { createElement, useEffect, useMemo, useRef, useState, useCallback } from "react";
import type { ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { getEventTimingStatus, getLateMinutes, getStaffInitials, getStatusForCheckIn, isDayOff as isDayOffDate, WORK_RULES } from "@/server/modules/attendance/utils/attendanceData";
import { ATTENDANCE_LOCATIONS, getNearestAttendanceLocation } from "@/server/modules/attendance/utils/attendanceLocations";
import type { AttendanceAction, AttendanceLocation, AttendanceRecord, AttendanceSnapshot, AttendanceStatus, SessionUser } from "@/shared/types";
import { dialog } from "@/components/common/dialog-manager";
import { requiresAttendanceReason } from "@/server/modules/attendance/utils/attendanceReason";
import { promptAttendanceReason } from "@/features/attendance/utils/promptAttendanceReason";
import { playSound, unlockAudio } from "@/features/attendance/utils/sounds";
import FaceScanModal from "@/features/attendance/components/face-scan-modal";
import EarlyCheckoutModal from "@/features/attendance/components/early-checkout-modal";
import { useLanguage } from "@/app/lib/language-context";
import { buildAttendanceScanUrl } from "@/features/attendance/utils/scan-url";
import { canvasToPngBlob, dataUrlToBlob, drawQrPosterBackground, loadQrPatternImage, sharePngFile } from "@/features/attendance/utils/qrPosterBackground";
import { QrPosterPreview } from "@/features/attendance/components/qr-poster-preview";
import { formatDateDisplay } from "@/lib/format/dates";
import { FACE_FEATURES_ENABLED } from "@/config/features";

const PENDING_TOKEN_KEY = "ann-pending-attendance-token";
const PENDING_CREATED_KEY = "ann-pending-attendance-created";
const LAST_VERIFIED_LOCATION_KEY = "ann-last-verified-attendance-location";
const GALLERY_SCAN_ENABLED = false;

// Server-side location validation returns this exact English message. The client
// re-renders it through i18n so it follows the active language (see `att.outsideOfficeArea`).
const OUTSIDE_OFFICE_AREA_MESSAGE =
  "You are outside the allowed office attendance area. Please move closer to the office and try again.";

async function getCurrentLocation(): Promise<{ latitude: number; longitude: number; accuracy: number } | null> {
  if (!navigator.geolocation) return null;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
  });
}

function todayWeekday() {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Phnom_Penh",
    weekday: "long",
  }).format(new Date());
}

function phnomPenhNow() {
  return new Date().toLocaleTimeString("en-US", {
    timeZone: "Asia/Phnom_Penh", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
}

function phnomPenhTime24() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date()).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {} as Record<string, string>);
}

function getLateMinutesNow(): number {
  const parts = phnomPenhTime24();
  return getLateMinutes(`${parts.hour}:${parts.minute}`);
}

function getCheckInStatusNow() {
  const parts = phnomPenhTime24();
  return getStatusForCheckIn(`${parts.hour}:${parts.minute}`);
}

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

function parseScanCategory(value: string | null | undefined): "check-in" | "check-out" | undefined {
  return value === "check-in" || value === "check-out" ? value : undefined;
}

function parseScanUrl(value: string): {
  token: string;
  category?: "check-in" | "check-out";
} | null {
  if (!value || !value.trim()) return null;

  // The QR code contains a raw attendance token string (hex), not a URL.
  // Accept both a raw token and a URL with attendanceToken/category params.
  try {
    const url = new URL(value, window.location.origin);
    const token = url.searchParams.get("attendanceToken") || "";
    if (token) {
      return {
        token,
        category: parseScanCategory(url.searchParams.get("category")),
      };
    }
  } catch {
    // Not a valid URL — fall through to treat the raw value as the token.
  }

  return { token: value.trim() };
}

function lastVerifiedLocationKey(userId?: string) {
  return userId ? `${LAST_VERIFIED_LOCATION_KEY}:${userId}` : LAST_VERIFIED_LOCATION_KEY;
}

function getStoredAttendanceLocation(userId?: string): AttendanceLocation | undefined {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(lastVerifiedLocationKey(userId)) || "null") as AttendanceLocation | null;
    if (!parsed?.nearestName) return undefined;
    return { ...parsed, source: "stored" };
  } catch {
    return undefined;
  }
}

function saveVerifiedAttendanceLocation(location: AttendanceLocation, userId?: string) {
  if (!location.insideApprovedArea || !location.nearestName) return;
  try {
    window.localStorage.setItem(lastVerifiedLocationKey(userId), JSON.stringify({
      ...location,
      source: "gps",
      verifiedAt: new Date().toISOString(),
    }));
  } catch {}
}

function buildUnverifiedAttendanceLocation(reason: string, nearestName?: string): AttendanceLocation {
  return {
    nearestName: nearestName || `GPS unavailable (${ATTENDANCE_LOCATIONS.map((location) => location.name).join(", ")})`,
    insideApprovedArea: false,
    warning: reason.slice(0, 160),
  };
}

async function scanQrFromImageFile(file: File): Promise<string | null> {
  const imageUrl = URL.createObjectURL(file);

  try {
    const image = new window.Image();
    image.decoding = "async";
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Could not read this image."));
    });
    image.src = imageUrl;
    await loaded;

    const maxSize = 1400;
    const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;

    context.drawImage(image, 0, 0, width, height);
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const result = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "attemptBoth" });
    return result?.data || null;
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

function statusClass(status: string) {
  return status.replace(/[\s_]+/g, "-");
}

// Server event type -> the AttendanceRecord field it fills. Used for the
// optimistic Today Attendance update right after a successful scan.
const EVENT_TYPE_FIELD: Record<string, AttendanceAction> = {
  MORNING_IN: "morningIn",
  LUNCH_OUT: "lunchOut",
  AFTERNOON_IN: "afternoonIn",
  END_OF_DAY_OUT: "endOut",
};

// Normalises a server `scannedAt` (ISO string, "HH:MM:SS" or a locale time
// string) to the "HH:MM:SS" shape stored on AttendanceRecord times.
function formatScannedTime(value?: string | null): string {
  if (!value) {
    return new Date().toLocaleTimeString("en-GB", {
      timeZone: "Asia/Phnom_Penh", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    });
  }
  if (value.includes("T")) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleTimeString("en-GB", {
        timeZone: "Asia/Phnom_Penh", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
      });
    }
  }
  const match = value.match(/(\d{1,2}:\d{2}(?::\d{2})?)/);
  return match ? match[1] : value;
}

export default function AttendancePage({
  snapshot,
  onRefresh,
  currentUser,
  attendanceToken,
  attendanceCategory,
}: {
  snapshot: AttendanceSnapshot;
  onRefresh: () => Promise<void>;
  currentUser: SessionUser | null;
  attendanceToken: string;
  attendanceCategory?: string;
}) {
  const canTrackOwnAttendance =
    currentUser?.role === "staff" ||
    currentUser?.role === "intern" ||
    currentUser?.role === "hr" ||
    currentUser?.role === "admin" ||
    currentUser?.role === "super_admin" ||
    currentUser?.role === "not_yet_role" ||
    currentUser?.role === "boss";
  const userStaffId = canTrackOwnAttendance
    ? currentUser.staffId || ""
    : "";
  const scanCategory = parseScanCategory(attendanceCategory);

  const isBoss = currentUser?.role === "boss";
  const isHR   = currentUser?.role === "hr";
  const isAdmin = currentUser?.role === "admin";
  const isSuperAdmin = currentUser?.role === "super_admin";
  // Privileged attendance view (all-staff list + QR display station) — admin
  // sees the attendance screen like super_admin.
  const isPrivilegedView = isBoss || isHR || isSuperAdmin || isAdmin;
  const canViewAllStaff = isPrivilegedView;

  const router = useRouter();
  const { t } = useLanguage();

  // Translate known server-side messages so they follow the active language.
  // Falls back to the original message when it is not one we localize.
  const localizeServerMessage = useCallback(
    (message?: string, fallback?: string) => {
      if (message === OUTSIDE_OFFICE_AREA_MESSAGE) return t("att.outsideOfficeArea");
      return message || fallback;
    },
    [t],
  );

  const [staffId, setStaffId]           = useState(userStaffId || snapshot.staff[0]?.id || "");
  const [busy, setBusy]                 = useState(false);
  const [activeTime, setActiveTime]     = useState(phnomPenhNow());
  const [qrImageUrls, setQrImageUrls]   = useState<{ checkIn: string | null; checkOut: string | null }>({ checkIn: null, checkOut: null });
  // Raw tokens kept so a download can re-render a high-resolution QR instead
  // of saving the small 400px on-screen preview.
  const [qrTokens, setQrTokens]         = useState<{ checkIn: string | null; checkOut: string | null }>({ checkIn: null, checkOut: null });
  const [qrDownloading, setQrDownloading] = useState<"check-in" | "check-out" | "both" | null>(null);
  const [qrError, setQrError]           = useState("");
  // Mobile fallback preview (real download link) when share/download is blocked
  const [posterPreview, setPosterPreview] = useState<{ blob: Blob; filename: string } | null>(null);
  const [scannerOpen, setScannerOpen]   = useState(false);
  const [faceScanOpen, setFaceScanOpen] = useState(false);
  const [earlyCheckoutOpen, setEarlyCheckoutOpen] = useState(false);
  const [earlyLunchOpen, setEarlyLunchOpen] = useState(false);
  const [scannerError, setScannerError] = useState("");
  const [scannerStatus, setScannerStatus] = useState(t("att.pointCamera"));
  const [locationChecking, setLocationChecking] = useState(false);
  const [dismissedScanKey, setDismissedScanKey] = useState("");
  // Optimistic today-record patch applied the instant a check-in/out succeeds,
  // so Today Attendance updates immediately instead of waiting for the success
  // dialog timer + a full snapshot refetch. Server values win once they land
  // (see `effectiveRecords` below — optimistic fields only fill gaps).
  const [optimisticRecord, setOptimisticRecord] = useState<
    (Partial<AttendanceRecord> & { staffId: string; date: string }) | null
  >(null);
  // When set, the Today list only shows staff whose status matches this chip.
  // Clicking the active chip again (or "All") clears the filter.
  const [statusFilter, setStatusFilter] = useState<string | null>(null);

  const autoSubmittedRef = useRef<string>("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scannerFrameRef = useRef<number | null>(null);
  const scannerSubmittingRef = useRef(false);
  const scannerLastFrameRef = useRef(0);
  const scannerStatusRef = useRef(scannerStatus);
  const qrImageInputRef = useRef<HTMLInputElement>(null);
  // Tracks which entry point opened the EarlyCheckoutModal so it submits with
  // the right method ("quick" for the one-tap button, "qr" for a QR scan).
  const earlyCheckoutSourceRef = useRef<"quick" | "qr" | "FACE">("quick");

  const currentScanKey = attendanceToken ? `${attendanceToken}` : "";
  const hasScanned  = !!currentScanKey && dismissedScanKey !== currentScanKey;
  const lateMinutes = hasScanned ? getLateMinutesNow() : 0;
  const isLateNow   = hasScanned && getCheckInStatusNow() === "late";

  const todayStr    = todayIso();
  const isDayOff    = isDayOffDate(todayStr, todayWeekday());

  // Records actually shown in Today Attendance: the server snapshot with the
  // optimistic patch merged in. Optimistic times/status only fill gaps, so
  // once the background refresh lands the server values take over untouched.
  const effectiveRecords = useMemo<AttendanceRecord[]>(() => {
    if (!optimisticRecord) return snapshot.records;
    let merged = false;
    const next = snapshot.records.map((record) => {
      if (record.staffId !== optimisticRecord.staffId || record.date !== optimisticRecord.date) return record;
      merged = true;
      const serverHasTimes = !!(record.morningIn || record.lunchOut || record.afternoonIn || record.endOut);
      return {
        ...record,
        morningIn: record.morningIn ?? optimisticRecord.morningIn,
        lunchOut: record.lunchOut ?? optimisticRecord.lunchOut,
        afternoonIn: record.afternoonIn ?? optimisticRecord.afternoonIn,
        endOut: record.endOut ?? optimisticRecord.endOut,
        status: !serverHasTimes && optimisticRecord.status ? optimisticRecord.status : record.status,
      };
    });
    if (merged) return next;
    // No server record for today yet — synthesise one so the new scan shows
    // in Today Attendance immediately (the refresh replaces it with the real
    // record, matched by staffId + date).
    return [
      ...next,
      {
        id: `optimistic-${optimisticRecord.staffId}-${optimisticRecord.date}`,
        staffId: optimisticRecord.staffId,
        date: optimisticRecord.date,
        morningIn: optimisticRecord.morningIn,
        lunchOut: optimisticRecord.lunchOut,
        afternoonIn: optimisticRecord.afternoonIn,
        endOut: optimisticRecord.endOut,
        status: optimisticRecord.status ?? "incomplete",
        note: "",
      },
    ];
  }, [snapshot.records, optimisticRecord]);

  // Record a successful scan locally right away (and kick off the background
  // refresh in parallel) instead of waiting for the success dialog to close.
  const applyOptimisticAttendance = useCallback(
    (eventType: string | undefined, scannedAt: string | undefined, status?: string) => {
      const field = eventType ? EVENT_TYPE_FIELD[eventType] : undefined;
      if (!userStaffId || !field) return;
      const time = formatScannedTime(scannedAt);
      const fallbackStatus: AttendanceStatus = eventType === "END_OF_DAY_OUT" ? "present" : "incomplete";
      setOptimisticRecord((prev) => ({
        staffId: userStaffId,
        date: todayIso(),
        morningIn: prev?.morningIn,
        lunchOut: prev?.lunchOut,
        afternoonIn: prev?.afternoonIn,
        endOut: prev?.endOut,
        ...(prev ?? {}),
        [field]: time,
        status: (status as AttendanceStatus | undefined) || fallbackStatus,
      }));
    },
    [userStaffId],
  );

  const todayRecord = effectiveRecords.find(
    (r) => r.staffId === userStaffId && r.date === todayStr
  );
  const alreadyCheckedIn  = !!todayRecord?.morningIn;
  const alreadyCheckedOut = !!todayRecord?.endOut;
  const hasAfternoonIn    = !!todayRecord?.afternoonIn;
  // A check-in is only fully complete once BOTH the morning and afternoon
  // check-ins are recorded. This keeps the check-in button enabled in the
  // afternoon so an employee who already checked in this morning can still
  // record their afternoon check-in (the backend picks the right event from
  // the current time window).
  const checkInComplete   = alreadyCheckedIn && hasAfternoonIn;

  // Early check-out is offered once the employee has checked in, has not yet
  // checked out, and it is still before the scheduled end-of-day time.
  const nowParts = phnomPenhTime24();
  const nowMinutes = Number(nowParts.hour) * 60 + Number(nowParts.minute);
  const [endHour, endMinute] = WORK_RULES.end.split(":").map(Number);
  const endOfDayStartMinutes = endHour * 60 + endMinute;
  const canEarlyCheckout =
    alreadyCheckedIn && !alreadyCheckedOut && nowMinutes < endOfDayStartMinutes;
  // Early lunch check-out window: the morning block between the work start
  // (08:00) and the lunch start (12:00). When a check-out is requested during
  // this window (after check-in, before a lunch check-out is recorded) it means
  // the employee wants to check out early for lunch.
  const [workStartHour, workStartMinute] = WORK_RULES.start.split(":").map(Number);
  const workStartMinutes = workStartHour * 60 + workStartMinute;
  const earlyLunchWindowEndMinutes = 12 * 60;
  const canEarlyLunchCheckout =
    alreadyCheckedIn &&
    !alreadyCheckedOut &&
    !todayRecord?.lunchOut &&
    nowMinutes >= workStartMinutes &&
    nowMinutes < earlyLunchWindowEndMinutes;

  const selectedStaff = useMemo(
    () => snapshot.staff.find((s) => s.id === staffId),
    [snapshot.staff, staffId]
  );

  const visibleStaff = canViewAllStaff
    ? snapshot.staff
    : snapshot.staff.filter((s) => s.id === userStaffId);

  const todayStatusCounts = useMemo(() => {
    const counts = { present: 0, late: 0, absent: 0, permission: 0, dayOff: 0, joinedEvent: 0, incomplete: 0 };
    for (const staff of visibleStaff) {
      const record = effectiveRecords.find((r) => r.staffId === staff.id && r.date === todayStr);
      const status = isDayOff ? "day off" : (record?.status || "absent");
      if (status === "day off") counts.dayOff += 1;
      // "incomplete" means the employee has started their day (e.g. morning
      // check-in done, not yet checked out) — they are NOT absent, so they get
      // their own bucket instead of being lumped into "absent".
      else if (status === "incomplete") counts.incomplete += 1;
      else if (status === "present") counts.present += 1;
      else if (status === "late") counts.late += 1;
      else if (status === "on_leave") counts.permission += 1;
      // A "Join Event" / official-work day is its own bucket so it is counted
      // (and shown) instead of being silently ignored.
      else if (status === "joined_event") counts.joinedEvent += 1;
      else if (status === "absent") counts.absent += 1;
      // Any other non-absent status is ignored rather than treated as absent.
    }
    return counts;
  }, [visibleStaff, effectiveRecords, todayStr, isDayOff]);

  // Resolve a staff member's current-day status (shared by the chips + list).
  const getStaffTodayStatus = useCallback(
    (id: string) => {
      const record = effectiveRecords.find((r) => r.staffId === id && r.date === todayStr);
      return isDayOff ? "day off" : (record?.status || "absent");
    },
    [effectiveRecords, todayStr, isDayOff],
  );

  // The list the user actually sees — narrowed to the selected status chip.
  const filteredStaff = useMemo(
    () => (statusFilter ? visibleStaff.filter((s) => getStaffTodayStatus(s.id) === statusFilter) : visibleStaff),
    [visibleStaff, statusFilter, getStaffTodayStatus],
  );

  // Toggle a status filter on/off when its chip is clicked.
  const toggleStatusFilter = useCallback((status: string) => {
    setStatusFilter((current) => (current === status ? null : status));
  }, []);

  const updateScannerStatus = useCallback((message: string) => {
    if (scannerStatusRef.current === message) return;
    scannerStatusRef.current = message;
    setScannerStatus(message);
  }, []);

  const clearPendingScan = useCallback((scanToken = attendanceToken) => {
    window.sessionStorage.removeItem(PENDING_TOKEN_KEY);
    window.sessionStorage.removeItem(PENDING_CREATED_KEY);

    if (scanToken) {
      setDismissedScanKey(scanToken);
    }

    const url = new URL(window.location.href);
    url.searchParams.delete("attendanceToken");
    url.searchParams.delete("category");
    window.history.replaceState({}, "", url.toString());
  }, [attendanceToken]);

  const submitAttendance = useCallback(async (
    scanToken = attendanceToken,
    locationWarning = "",
    location?: AttendanceLocation,
    reason?: string,
    category?: "check-in" | "check-out"
  ) => {
    if (!currentUser?.id) {
      playSound("permission-rejected");
      await dialog.show({ icon: "error", title: t("att.notLinked"), text: t("att.notLinkedText"), confirmButtonColor: "var(--company)" });
      return;
    }
    if (!scanToken) {
      playSound("permission-rejected");
      await dialog.show({ icon: "warning", title: t("att.scanRequired"), text: t("att.scanRequiredText"), confirmButtonColor: "var(--company)" });
      return;
    }

    // Determine which event the server will record so the reason prompt
    // matches the actual attendance action.
    const parts = phnomPenhTime24();
    const scanTime = `${parts.hour}:${parts.minute}`;
    const nowMinutes = Number(parts.hour) * 60 + Number(parts.minute);
    const [endHour, endMinute] = WORK_RULES.end.split(":").map(Number);
    const endOfDayStart = endHour * 60 + endMinute;
    const effectiveCategory = category ?? scanCategory;

    let eventAction: AttendanceAction | null = null;
    if (effectiveCategory === "check-out") {
      if (!alreadyCheckedIn) {
        eventAction = null;
      } else if (nowMinutes < endOfDayStart && !todayRecord?.lunchOut) {
        eventAction = "lunchOut";
      } else if (!alreadyCheckedOut) {
        eventAction = "endOut";
      }
    } else if (!alreadyCheckedIn) {
      eventAction = "morningIn";
    } else if (!todayRecord?.afternoonIn) {
      eventAction = "afternoonIn";
    }

    // Early check-out via QR follows the same flow as the quick check-out: if
    // the employee scans the check-out QR before their scheduled time, ask for
    // a reason through the EarlyCheckoutModal (instead of the generic prompt).
    if (effectiveCategory === "check-out" && alreadyCheckedIn && !alreadyCheckedOut && !reason) {
      const [workStartH, workStartM] = WORK_RULES.start.split(":").map(Number);
      const workStartMin = workStartH * 60 + workStartM;
      const earlyLunchEndMin = 12 * 60;
      if (!todayRecord?.lunchOut && nowMinutes >= workStartMin && nowMinutes < earlyLunchEndMin) {
        earlyCheckoutSourceRef.current = "qr";
        setEarlyLunchOpen(true);
        return;
      }
      if (nowMinutes < endOfDayStart) {
        earlyCheckoutSourceRef.current = "qr";
        setEarlyCheckoutOpen(true);
        return;
      }
    }

    // Prompt for reason if required
    let finalReason = reason;
    if (!finalReason && eventAction && requiresAttendanceReason(eventAction, scanTime)) {
      finalReason = await promptAttendanceReason(eventAction);
      if (!finalReason) {
        clearPendingScan(scanToken);
        return;
      }
    }

    setBusy(true);
    // Show a loading dialog while the attendance request is being submitted so
    // the user gets clear feedback after checking in / out. It is replaced by
    // the success/error dialog shown below (every code path shows one).
    void dialog.show({
      icon: "loading",
      title: t("att.submitting"),
      html: `<p style="color:var(--muted);font-size:0.9rem;">${t("att.pleaseWait")}</p>`,
      allowOutsideClick: false,
      iconColor: "var(--company)",
    });
    try {
      const response = await fetch("/api/v1/attendance/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: scanToken,
          category: effectiveCategory,
          reason: finalReason,
          // Forward the verified GPS location so the server can enforce the
          // office geofence. Without this the QR scan would be accepted from
          // anywhere (the server only validates when a location is present).
          location:
            location?.latitude !== undefined && location?.longitude !== undefined
              ? {
                  latitude: location.latitude,
                  longitude: location.longitude,
                  accuracy: location.accuracyM,
                }
              : undefined,
        }),
      });
      const responseText = await response.text();
      let payload;
      try {
        payload = responseText ? JSON.parse(responseText) : null;
      } catch {
        throw new Error(t("att.invalidResponse"));
      }
      if (!payload || typeof payload !== "object") {
        throw new Error(`${t("att.emptyResponse")} (${response.status}). ${t("att.invalidResponse")}`);
      }

      if (!response.ok) {
        playSound("permission-rejected");
        const message = localizeServerMessage(payload.message, t("att.scanRejected"));
        await dialog.show({ icon: "error", title: t("att.rejected"), text: message, confirmButtonColor: "var(--academy)" });
        clearPendingScan(scanToken);
        return;
      }

      if (!payload.success) {
        playSound("permission-rejected");
        await dialog.show({ icon: "error", title: t("att.rejected"), text: localizeServerMessage(payload.message, t("att.scanRejected")), confirmButtonColor: "var(--academy)" });
        clearPendingScan(scanToken);
        return;
      }

      const eventType = payload.data?.eventType || "attendance";
      const time = payload.data?.scannedAt || "";
      const status = payload.data?.attendanceStatus || "present";
      const message = payload.message || t("att.successDefault");

      // Update Today Attendance immediately: patch the record locally and
      // start the background refresh now, in parallel with the success
      // dialog below (previously the refresh waited for the dialog timer).
      applyOptimisticAttendance(eventType, time, status);
      void onRefresh();

      const eventLabels: Record<string, string> = {
        MORNING_IN: t("dash.morningCheckIn"),
        LUNCH_OUT: t("dash.lunchCheckOut"),
        AFTERNOON_IN: t("dash.afternoonCheckIn"),
        END_OF_DAY_OUT: t("dash.endCheckOut"),
      };

      const eventLabel = eventLabels[eventType] || eventType;

      if (eventType === "MORNING_IN" && status === "late") {
        playSound("checkin-late");
        await dialog.show({
          icon: "warning", title: t("att.checkedInLateTitle"),
          html: `<p style="font-size:1rem;margin:0.3rem 0;"><strong>${currentUser?.name}</strong></p>
                 <p>${t("att.event")}: <strong>${eventLabel}</strong></p>
                 <p>${t("att.time")}: <strong>${time}</strong></p>
                 <p style="color:#b7791f;font-weight:600;">${message}</p>
                 <p style="color:#888;font-size:0.85rem;margin-top:0.5rem;">${t("att.tryArriveOnTime")}</p>`,
          confirmButtonColor: "#b7791f", timer: 5000, timerProgressBar: true,
        });
      } else if (eventType === "END_OF_DAY_OUT") {
        playSound("checkout");
        await dialog.show({
          icon: "success", title: t("att.seeYouTomorrow"),
          html: `<p style="font-size:1rem;margin:0.3rem 0;"><strong>${currentUser?.name}</strong></p>
                 <p>${t("att.event")}: <strong>${eventLabel}</strong></p>
                 <p>${t("att.time")}: <strong>${time}</strong></p>
                 <p style="color:#087f5b;font-weight:600;">${t("att.haveGoodDay")}</p>
                 <p style="color:#555;font-size:0.85rem;margin-top:0.4rem;">${t("att.restWell")}</p>`,
          confirmButtonColor: "#086444", timer: 5000, timerProgressBar: true,
        });
      } else {
        playSound("checkin-ontime");
        await dialog.show({
          icon: "success", title: `${eventLabel} ${t("att.recorded")}`,
          html: `<p style="font-size:1rem;margin:0.3rem 0;"><strong>${currentUser?.name}</strong></p>
                 <p>${t("att.event")}: <strong>${eventLabel}</strong></p>
                 <p>${t("att.time")}: <strong>${time}</strong></p>
                 <p style="color:#087f5b;font-weight:600;">${t("att.successDefault")}</p>`,
          confirmButtonColor: "#086444", timer: 3000, timerProgressBar: true,
        });
      }

      clearPendingScan(scanToken);
      // Today Attendance was already updated optimistically + refreshed above.
    } catch (error) {
      clearPendingScan(scanToken);
      playSound("permission-rejected");
      await dialog.show({
        icon: "error",
        title: t("att.attendanceNotConfirmed"),
        text: error instanceof Error ? error.message : t("att.couldNotReach"),
        confirmButtonColor: "#086444",
      });
    } finally {
      setBusy(false);
    }
  }, [
    currentUser,
    attendanceToken,
    onRefresh,
    applyOptimisticAttendance,
    clearPendingScan,
    scanCategory,
    alreadyCheckedIn,
    alreadyCheckedOut,
    todayRecord,
    t,
    localizeServerMessage,
  ]);
  const checkLocationAndSubmit = useCallback(async (
    scanToken = attendanceToken,
    category?: "check-in" | "check-out"
  ) => {
    async function getManualAttendanceLocation(reason: string): Promise<AttendanceLocation | undefined> {
      const storedLocation = getStoredAttendanceLocation(currentUser?.id);
      const defaultBranch =
        storedLocation?.nearestName && ATTENDANCE_LOCATIONS.some((location) => location.name === storedLocation.nearestName)
          ? storedLocation.nearestName
          : ATTENDANCE_LOCATIONS[0]?.name;

      let selectedBranch = defaultBranch;

      const result = await dialog.show({
        icon: "warning",
        title: t("att.selectLocation"),
        html: `<p>${reason}</p>
               <p style="color:var(--muted);font-size:0.85rem;margin-top:0.5rem;">${t("att.chooseBranch")}</p>`,
        showCancelButton: true,
        confirmButtonText: t("att.continue"),
        cancelButtonText: t("att.cancel"),
        confirmButtonColor: "var(--company)",
        cancelButtonColor: "var(--academy)",
        validate: () => (selectedBranch ? null : t("att.chooseBranchValidator")),
        children: createElement(
          "div",
          {
            style: {
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
              textAlign: "left",
            },
          },
          ATTENDANCE_LOCATIONS.map((location) =>
            createElement(
              "label",
              {
                key: location.name,
                style: {
                  display: "flex",
                  alignItems: "center",
                  gap: "0.6rem",
                  padding: "0.6rem 0.75rem",
                  border: "1.5px solid var(--line)",
                  borderRadius: "12px",
                  cursor: "pointer",
                  fontSize: "0.88rem",
                  color: "var(--ink)",
                },
              },
              createElement("input", {
                type: "radio",
                name: "attendance-branch",
                value: location.name,
                defaultChecked: location.name === defaultBranch,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                  selectedBranch = event.target.value;
                },
              }),
              location.name
            )
          )
        ),
      });

      if (!result.isConfirmed || !selectedBranch) return undefined;
      return buildUnverifiedAttendanceLocation(reason, selectedBranch);
    }

    async function confirmQrOnlySubmit(
      reason: string,
      locationWarning = "",
      location?: AttendanceLocation,
      qrCategory?: "check-in" | "check-out"
    ) {
      const selectedLocation = location || await getManualAttendanceLocation(reason);
      if (!selectedLocation) {
        clearPendingScan(scanToken);
        return;
      }

      const isGpsLocation = selectedLocation.source === "gps";
      const result = await dialog.show({
        icon: "warning",
        title: isGpsLocation ? t("att.locationOutside") : t("att.locationNotGps"),
        html: isGpsLocation
          ? `<p>${t("att.gpsOutsideText")} <strong>${selectedLocation.nearestName}</strong>, ${t("att.outsideRadius")}</p>`
          : `<p>${t("att.submittedAs")} <strong>${selectedLocation.nearestName}</strong>.</p>
             <p style="color:var(--muted);font-size:0.85rem;margin-top:0.5rem;">${t("att.branchShowTelegram")}</p>`,
        showCancelButton: true,
        confirmButtonText: t("att.continue"),
        cancelButtonText: t("att.cancel"),
        confirmButtonColor: "var(--company)",
        cancelButtonColor: "var(--academy)",
      });

      if (result.isConfirmed) {
        await submitAttendance(
          scanToken,
          locationWarning,
          selectedLocation,
          undefined,
          qrCategory
        );
      } else {
        clearPendingScan(scanToken);
      }
    }
    if (!navigator.geolocation) {
      playSound("permission-rejected");
      const reason = t("att.noLocationSupport");
      await confirmQrOnlySubmit(
        reason,
        "GPS unavailable - manual branch selected",
        undefined,
        category
      );
      return;
    }

    setLocationChecking(true);
    void dialog.show({
      icon: "loading",
      title: t("att.checkingLocation"),
      html: `<p style="color:var(--muted);font-size:0.9rem;">${t("att.verifyingWithin")}</p>`,
      allowOutsideClick: false,
    });

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setLocationChecking(false);
        dialog.close();
        const nearestLocation = getNearestAttendanceLocation(pos.coords.latitude, pos.coords.longitude);
        const effectiveDist = Math.max(0, nearestLocation.distance - pos.coords.accuracy * 0.5);
        const attendanceLocation: AttendanceLocation = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyM: pos.coords.accuracy,
          nearestName: nearestLocation.name,
          distanceM: nearestLocation.distance,
          insideApprovedArea: effectiveDist <= nearestLocation.radiusM,
          source: "gps",
          verifiedAt: new Date().toISOString(),
        };

        if (effectiveDist > nearestLocation.radiusM) {
          playSound("permission-rejected");
          await confirmQrOnlySubmit(
            `${t("att.gpsOutsideReason")} <strong>${nearestLocation.name}</strong> - <strong>${Math.round(nearestLocation.distance)}m</strong> (GPS +/-${Math.round(pos.coords.accuracy)}m).`,
            "GPS outside approved attendance area",
            attendanceLocation,
            category
          );
          return;
        }
        saveVerifiedAttendanceLocation(attendanceLocation, currentUser?.id);
        await submitAttendance(scanToken, "", attendanceLocation, undefined, category);
      },
      async (err) => {
        setLocationChecking(false);
        dialog.close();
        playSound("permission-rejected");
        const reason = err.message || t("att.locationDenied");
        await confirmQrOnlySubmit(
          reason,
          "GPS unavailable - manual branch selected",
          undefined,
          category
        );
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }
    );
  }, [attendanceToken, submitAttendance, clearPendingScan, currentUser?.id, t]);

  // Early check-out: submit the reason chosen in the EarlyCheckoutModal and
  // record an early END_OF_DAY_OUT. Resolves to a result the modal uses to show
  // either a success state or an inline error.
  const handleEarlyCheckoutSubmit = useCallback(
    async (
      reason: string,
      // "quick" = the dashboard one-tap button, "FACE" = the face-scan flow.
      // QR is still accepted for callers that arrive from an actual QR scan.
      method: "quick" | "qr" | "FACE" = "quick",
      // Which boundary the early check-out is before. Defaults to end-of-day.
      session: "end-of-day" | "lunch" = "end-of-day",
    ): Promise<{ ok: boolean; message?: string }> => {
      if (!currentUser?.id) {
        return { ok: false, message: t("att.notLinkedText") };
      }

      setBusy(true);
      try {
        const location = await getCurrentLocation();
        const response = await fetch("/api/v1/attendance/early-checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason, method, session, location }),
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload?.success) {
          playSound("permission-rejected");
          return {
            ok: false,
            message: localizeServerMessage(payload?.message, t("att.earlyCheckoutFailed")),
          };
        }

        playSound("checkout");
        applyOptimisticAttendance(payload.data?.eventType ?? (session === "lunch" ? "LUNCH_OUT" : "END_OF_DAY_OUT"), payload.data?.scannedAt ?? new Date().toISOString(), payload.data?.status ?? payload.data?.attendanceStatus);
        void onRefresh();
        return { ok: true };
      } catch (error) {
        playSound("permission-rejected");
        return {
          ok: false,
          message:
            error instanceof Error
              ? error.message
              : t("att.couldNotReach"),
        };
      } finally {
        setBusy(false);
      }
    },
    [currentUser, onRefresh, applyOptimisticAttendance, t, localizeServerMessage],
  );

  // Quick check-in / check-out: record attendance with one tap (no QR/face scan).
  // The backend decides which event to record from the intent + today's records.
  const handleQuickAttendance = useCallback(
    async (intent: "check-in" | "check-out") => {
      if (!currentUser?.id) {
        playSound("permission-rejected");
        await dialog.show({
          icon: "error",
          title: t("att.notLinked"),
          text: t("att.notLinkedText"),
          confirmButtonColor: "var(--company)",
        });
        return;
      }

      // A late morning OR afternoon check-in must include a reason. The employee
      // is prompted to choose/type one before the request is sent (mirrors the QR
      // flow). The quick "check-in" intent records MORNING_IN when not yet checked
      // in, otherwise AFTERNOON_IN.
      let quickReason: string | undefined;
      if (intent === "check-in") {
        const parts = phnomPenhTime24();
        const scanTime = `${parts.hour}:${parts.minute}`;
        const checkInAction: AttendanceAction | null = !alreadyCheckedIn
          ? "morningIn"
          : !todayRecord?.afternoonIn
            ? "afternoonIn"
            : null;
        if (checkInAction && requiresAttendanceReason(checkInAction, scanTime)) {
          const prompted = await promptAttendanceReason(checkInAction);
          if (!prompted) return;
          quickReason = prompted;
        }
      }

      setBusy(true);
      // Loading dialog shown while the quick check-in / check-out is submitted.
      // It is replaced by the success/error dialog below (every path shows one).
      void dialog.show({
        icon: "loading",
        title: t("att.submitting"),
        html: `<p style="color:var(--muted);font-size:0.9rem;">${t("att.pleaseWait")}</p>`,
        allowOutsideClick: false,
        iconColor: "var(--company)",
      });
      try {
        const location = await getCurrentLocation();
        const response = await fetch("/api/v1/attendance/quick", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent, location, reason: quickReason }),
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload?.success) {
          playSound("permission-rejected");
          await dialog.show({
            icon: "error",
            title: t("att.attendanceNotRecorded"),
            text: localizeServerMessage(payload?.message, t("att.couldNotRecord")),
            confirmButtonColor: "var(--academy)",
          });
          return;
        }

        const eventType = payload.data?.eventType as string | undefined;
        const time = payload.data?.scannedAt
          ? new Date(payload.data.scannedAt).toLocaleTimeString("en-US", {
              timeZone: "Asia/Phnom_Penh",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })
          : "";
        const status = payload.data?.status as string | undefined;

        const eventLabels: Record<string, string> = {
          MORNING_IN: t("dash.morningCheckIn"),
          LUNCH_OUT: t("dash.lunchCheckOut"),
          AFTERNOON_IN: t("dash.afternoonCheckIn"),
          END_OF_DAY_OUT: t("dash.endCheckOut"),
        };
        const eventLabel = (eventType && eventLabels[eventType]) || t("att.title");

        // Update Today Attendance immediately (optimistic patch + background
        // refresh in parallel) instead of after the success dialog timer.
        applyOptimisticAttendance(eventType, payload.data?.scannedAt, status);
        void onRefresh();

        if (eventType === "MORNING_IN" && status === "late") {
          playSound("checkin-late");
        } else if (eventType === "END_OF_DAY_OUT") {
          playSound("checkout");
        } else {
          playSound("checkin-ontime");
        }

        await dialog.show({
          icon: "success",
          title: `${eventLabel} ${t("att.recorded")}`,
          html: `<p style="font-size:1rem;margin:0.3rem 0;"><strong>${currentUser?.name}</strong></p>
                 <p>${t("att.event")}: <strong>${eventLabel}</strong></p>
                 <p>${t("att.time")}: <strong>${time}</strong></p>
                 <p style="color:#087f5b;font-weight:600;">${payload.message || t("att.successDefault")}</p>`,
          confirmButtonColor: "#086444",
          timer: 3000,
          timerProgressBar: true,
        });

      } catch (error) {
        playSound("permission-rejected");
        await dialog.show({
          icon: "error",
          title: t("att.attendanceNotConfirmed"),
          text:
            error instanceof Error
              ? error.message
              : t("att.couldNotReach"),
          confirmButtonColor: "#086444",
        });
      } finally {
        setBusy(false);
      }
    },
    [currentUser, onRefresh, applyOptimisticAttendance, t, alreadyCheckedIn, todayRecord, localizeServerMessage],
  );

  const handleQrImageSelected = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      setScannerError("");
      const data = await scanQrFromImageFile(file);
      const parsed = data ? parseScanUrl(data) : null;
      if (!parsed) {
        playSound("permission-rejected");
        await dialog.show({
          icon: "warning",
          title: t("att.qrNotFound"),
          text: t("att.qrNotFoundText"),
          confirmButtonColor: "var(--company)",
        });
        return;
      }

      window.sessionStorage.setItem(PENDING_TOKEN_KEY, parsed.token);
      window.sessionStorage.setItem(PENDING_CREATED_KEY, String(Date.now()));
      await checkLocationAndSubmit(parsed.token, parsed.category);
    } catch (error) {
      playSound("permission-rejected");
      const message = error instanceof Error ? error.message : t("att.couldNotScanImage");
      await dialog.show({
        icon: "error",
        title: t("att.imageScanFailed"),
        text: message,
        confirmButtonColor: "var(--academy)",
      });
    }
  }, [checkLocationAndSubmit, t]);
  useEffect(() => {
    if (!hasScanned || !currentUser?.id || busy) return;
    const scanKey = currentScanKey;
    if (autoSubmittedRef.current === scanKey) return;
    const alreadyDone = alreadyCheckedIn && alreadyCheckedOut;
    if (alreadyDone) {
      clearPendingScan();
      return;
    }
    autoSubmittedRef.current = scanKey;
    checkLocationAndSubmit(undefined, scanCategory);
  }, [hasScanned, currentUser, currentScanKey, alreadyCheckedIn, alreadyCheckedOut, busy, checkLocationAndSubmit, clearPendingScan, scanCategory]);

  const closeScanner = useCallback(() => {
    setScannerOpen(false);
    scannerSubmittingRef.current = false;
    if (scannerFrameRef.current !== null) {
      window.cancelAnimationFrame(scannerFrameRef.current);
      scannerFrameRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    if (!scannerOpen) return;

    let cancelled = false;
    setScannerError("");
    updateScannerStatus(t("att.startingCamera"));
    scannerSubmittingRef.current = false;
    scannerLastFrameRef.current = 0;

    async function startScanner() {
      try {
        if (!window.isSecureContext) {
          setScannerError(t("att.httpsNeeded"));
          updateScannerStatus(t("att.cameraUnavailable"));
          return;
        }

        if (!navigator.mediaDevices?.getUserMedia) {
          setScannerError(t("att.noCameraSupport"));
          return;
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        updateScannerStatus(t("att.pointCamera"));

        const scanFrame = (timestamp: number) => {
          if (cancelled || scannerSubmittingRef.current) return;
          if (timestamp - scannerLastFrameRef.current < 180) {
            scannerFrameRef.current = window.requestAnimationFrame(scanFrame);
            return;
          }
          scannerLastFrameRef.current = timestamp;

          const canvas = canvasRef.current;
          const context = canvas?.getContext("2d", { willReadFrequently: true });
          if (video.readyState === video.HAVE_ENOUGH_DATA && canvas && context) {
            const sourceSize = Math.min(video.videoWidth, video.videoHeight) * 0.72;
            const sourceX = (video.videoWidth - sourceSize) / 2;
            const sourceY = (video.videoHeight - sourceSize) / 2;
            const scanSize = 420;
            if (canvas.width !== scanSize) canvas.width = scanSize;
            if (canvas.height !== scanSize) canvas.height = scanSize;
            context.drawImage(video, sourceX, sourceY, sourceSize, sourceSize, 0, 0, scanSize, scanSize);
            const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
            const result = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "dontInvert" });
            if (result?.data) {
              const parsed = parseScanUrl(result.data);
              if (!parsed) {
                updateScannerStatus(t("att.qrNotAttendance"));
              } else {
                scannerSubmittingRef.current = true;
                updateScannerStatus(t("att.qrFoundChecking"));
                closeScanner();
                window.sessionStorage.setItem(PENDING_TOKEN_KEY, parsed.token);
                window.sessionStorage.setItem(PENDING_CREATED_KEY, String(Date.now()));
                checkLocationAndSubmit(parsed.token, parsed.category);
                return;
              }
            }
          }
          scannerFrameRef.current = window.requestAnimationFrame(scanFrame);
        };

        scannerFrameRef.current = window.requestAnimationFrame(scanFrame);
      } catch (error) {
        const message = error instanceof Error ? error.message : t("att.cameraDenied");
        setScannerError(message);
        updateScannerStatus(t("att.cameraUnavailable"));
      }
    }

    startScanner();

    return () => {
      cancelled = true;
      if (scannerFrameRef.current !== null) {
        window.cancelAnimationFrame(scannerFrameRef.current);
        scannerFrameRef.current = null;
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [scannerOpen, closeScanner, checkLocationAndSubmit, updateScannerStatus, t]);

  useEffect(() => {
    const unlock = () => {
      unlockAudio();
      document.removeEventListener("touchstart", unlock);
      document.removeEventListener("click", unlock);
    };
    document.addEventListener("touchstart", unlock, { once: true });
    document.addEventListener("click", unlock, { once: true });
  }, []);

  useEffect(() => {
    if (userStaffId) setStaffId(userStaffId);
  }, [userStaffId]);

  useEffect(() => {
    const timer = window.setInterval(() => setActiveTime(phnomPenhNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const buildScanUrl = useCallback(
    (token: string, category?: "check-in" | "check-out"): string =>
      buildAttendanceScanUrl(token, category, window.location.origin),
    [],
  );

  useEffect(() => {
    let mounted = true;

    // The check-in / check-out QR codes are permanent and never expire, so we
    // load them once and never auto-refresh. The manual refresh button still
    // works (it reloads the same permanent codes).
    async function loadQr() {
      try {
        const response = await fetch("/api/v1/attendance/qr/display", { cache: "no-store" });
        const payload = await response.json();
        if (mounted && payload.checkIn && payload.checkOut) {
          const [checkInUrl, checkOutUrl] = await Promise.all([
            QRCode.toDataURL(buildScanUrl(payload.checkIn.token, payload.checkIn.category), {
              width: 400,
              margin: 2,
              color: { dark: "#0f1e1a", light: "#ffffff" },
            }),
            QRCode.toDataURL(buildScanUrl(payload.checkOut.token, payload.checkOut.category), {
              width: 400,
              margin: 2,
              color: { dark: "#0f1e1a", light: "#ffffff" },
            }),
          ]);
          if (!mounted) return;
          setQrImageUrls({ checkIn: checkInUrl, checkOut: checkOutUrl });
          setQrTokens({ checkIn: payload.checkIn.token, checkOut: payload.checkOut.token });
          setQrError("");
        }
      } catch {
        if (mounted) setQrError("Failed to load QR codes.");
      }
    }

    loadQr();
    return () => {
      mounted = false;
    };
  }, [buildScanUrl]);

  // ── QR download (available to every signed-in user, no role gate) ──
  // Re-renders the permanent token at print resolution (1024px) so the saved
  // file stays scannable when printed, instead of the 400px on-screen preview.
  const buildHighResQr = useCallback(
    async (category: "check-in" | "check-out"): Promise<string | null> => {
      const token = category === "check-in" ? qrTokens.checkIn : qrTokens.checkOut;
      if (token) {
        return QRCode.toDataURL(buildScanUrl(token, category), {
          width: 1024,
          margin: 2,
          color: { dark: "#0f1e1a", light: "#ffffff" },
        });
      }
      return category === "check-in" ? qrImageUrls.checkIn : qrImageUrls.checkOut;
    },
    [buildScanUrl, qrTokens, qrImageUrls],
  );

  // Mobile-safe save: native share sheet first, otherwise a preview dialog
  // with a real download link. (A programmatic anchor click after async
  // work is ignored by iOS Safari and many in-app webviews.)
  const saveQrImage = useCallback(async (blob: Blob, filename: string) => {
    if (!(await sharePngFile(blob, filename))) {
      setPosterPreview({ blob, filename });
    }
  }, []);

  const handleDownloadQr = useCallback(
    async (category: "check-in" | "check-out") => {
      if (qrDownloading) return;
      setQrDownloading(category);
      try {
        const dataUrl = await buildHighResQr(category);
        if (!dataUrl) throw new Error("QR not loaded");
        await saveQrImage(await dataUrlToBlob(dataUrl), `attendance-${category}-qr.png`);
      } catch {
        await dialog.show({
          icon: "error",
          title: t("att.downloadQr"),
          text: t("att.downloadQrFailed"),
          confirmButtonColor: "var(--company)",
        });
      } finally {
        setQrDownloading(null);
      }
    },
    [buildHighResQr, qrDownloading, t, saveQrImage],
  );

  // Downloads both codes as one printable poster (same idea as the QR
  // display station), so office staff can print a single sheet.
  const handleDownloadBothQr = useCallback(async () => {
    if (qrDownloading) return;
    setQrDownloading("both");
    try {
      const [checkInUrl, checkOutUrl] = await Promise.all([
        buildHighResQr("check-in"),
        buildHighResQr("check-out"),
      ]);
      if (!checkInUrl && !checkOutUrl) throw new Error("QR not loaded");

      const loadImage = (src: string | null): Promise<HTMLImageElement | null> =>
        src
          ? new Promise((resolve) => {
              const img = new window.Image();
              img.onload = () => resolve(img);
              img.onerror = () => resolve(null);
              img.src = src;
            })
          : Promise.resolve(null);
      const [checkInImg, checkOutImg] = await Promise.all([loadImage(checkInUrl), loadImage(checkOutUrl)]);

      const W = 1400;
      const H = 1000;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");

      // Woven-triangle pattern background, clean white wash (shared helper)
      const patternImg = await loadQrPatternImage();
      drawQrPosterBackground(ctx, W, H, patternImg);

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const cx = W / 2;

      ctx.fillStyle = "#059669";
      ctx.beginPath();
      ctx.roundRect(cx - 170, 56, 340, 56, 28);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 26px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
      ctx.fillText("ANN & ASSOCIATES", cx, 85);

      ctx.fillStyle = "#0f172a";
      ctx.font = "800 68px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
      ctx.fillText("Scan Attendance", cx, 192);

      ctx.fillStyle = "#64748b";
      ctx.font = "500 26px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
      ctx.fillText("Scan the QR code that matches your action", cx, 242);

      const cards: { img: HTMLImageElement | null; label: string; accent: string }[] = [
        { img: checkInImg, label: "Check In", accent: "#059669" },
        { img: checkOutImg, label: "Check Out", accent: "#e11d48" },
      ];
      const cardW = 520;
      const cardH = 600;
      const cardGap = 80;
      const cardStartX = cx - (cardW * 2 + cardGap) / 2;
      const cardY = 300;

      cards.forEach((card, i) => {
        const cardX = cardStartX + i * (cardW + cardGap);
        ctx.save();
        ctx.shadowColor = "rgba(15, 23, 42, 0.10)";
        ctx.shadowBlur = 40;
        ctx.shadowOffsetY = 16;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.roundRect(cardX, cardY, cardW, cardH, 32);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(cardX, cardY, cardW, cardH, 32);
        ctx.stroke();

        const qrSize = 384;
        const qrX = cardX + (cardW - qrSize) / 2;
        const qrY = cardY + 60;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.roundRect(qrX - 20, qrY - 20, qrSize + 40, qrSize + 40, 24);
        ctx.fill();
        ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
        ctx.lineWidth = 2;
        ctx.stroke();
        if (card.img) ctx.drawImage(card.img, qrX, qrY, qrSize, qrSize);

        const pillW = 220;
        const pillH = 56;
        const pillX = cardX + (cardW - pillW) / 2;
        const pillY = qrY + qrSize + 48;
        ctx.fillStyle = card.accent;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = "700 28px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
        ctx.fillText(card.label, cardX + cardW / 2, pillY + pillH / 2 + 1);
      });

      ctx.fillStyle = "#64748b";
      ctx.font = "500 22px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
      ctx.fillText("Permanent QR codes  ·  Never expire", cx, H - 40);

      await saveQrImage(await canvasToPngBlob(canvas), "attendance-qr-codes.png");
    } catch {
      await dialog.show({
        icon: "error",
        title: t("att.downloadQr"),
        text: t("att.downloadQrFailed"),
        confirmButtonColor: "var(--company)",
      });
    } finally {
      setQrDownloading(null);
    }
  }, [buildHighResQr, qrDownloading, t, saveQrImage]);

  function renderQrPanel() {
    const canDownload = !!(qrImageUrls.checkIn || qrImageUrls.checkOut);
    const qrTiles: {
      key: "check-in" | "check-out";
      modifier: string;
      badge: string;
      caption: string;
      imageUrl: string | null;
      alt: string;
    }[] = [
      {
        key: "check-in",
        modifier: "att-qr-tile--in",
        badge: t("att.checkIn"),
        caption: t("att.scanToCheckIn"),
        imageUrl: qrImageUrls.checkIn,
        alt: "Check-In QR",
      },
      {
        key: "check-out",
        modifier: "att-qr-tile--out",
        badge: t("att.checkOut"),
        caption: t("att.scanToCheckOut"),
        imageUrl: qrImageUrls.checkOut,
        alt: "Check-Out QR",
      },
    ];
    return (
      <div className="qr-card">
        <div className="att-qr-grid">
          {qrTiles.map((tile) => (
            <div key={tile.key} className={`att-qr-tile ${tile.modifier}`}>
              <span className="att-qr-badge">{tile.badge}</span>
              <div className="att-qr-frame">
                {tile.imageUrl ? (
                  <Image
                    src={tile.imageUrl}
                    alt={tile.alt}
                    width={200}
                    height={200}
                    unoptimized
                  />
                ) : (
                  <div className="att-qr-loading">
                    <span>{t("att.loading")}</span>
                  </div>
                )}
              </div>
              <p className="att-qr-caption">{tile.caption}</p>
              <button
                type="button"
                className="qr-download-btn"
                onClick={() => void handleDownloadQr(tile.key)}
                disabled={!tile.imageUrl || qrDownloading !== null}
                aria-label={tile.key === "check-in" ? t("att.downloadCheckInQr") : t("att.downloadCheckOutQr")}
                title={tile.key === "check-in" ? t("att.downloadCheckInQr") : t("att.downloadCheckOutQr")}
              >
                <Download size={14} />
                <span>{qrDownloading === tile.key ? t("att.loading") : t("att.downloadQr")}</span>
              </button>
            </div>
          ))}
        </div>
        <div className="qr-card-footer">
          <span>
            <Clock size={13} /> {t("att.scanQrMatch")}
          </span>
          <button
            type="button"
            className="qr-download-both-btn"
            onClick={() => void handleDownloadBothQr()}
            disabled={!canDownload || qrDownloading !== null}
            aria-label={t("att.downloadBothQr")}
            title={t("att.downloadBothQr")}
          >
            <Download size={14} />
            <span>{qrDownloading === "both" ? t("att.loading") : t("att.downloadBothQr")}</span>
          </button>
        </div>
        {qrError && <div className="alert-box bad">{qrError}</div>}
      </div>
    );
  }
  function renderOwnScanPanel() {
    return (
      <div className="scan-panel">
        {/* Status Card */}
        <div className="status-card">
          <div className="status-card-header">
            <div className="status-avatar" aria-hidden="true">
              {selectedStaff?.photoUrl ? (
                <Image src={selectedStaff.photoUrl} alt="" width={48} height={48} />
              ) : selectedStaff ? (
                getStaffInitials(selectedStaff.name)
              ) : (
                currentUser?.name?.[0] || "?"
              )}
            </div>
            <div className="status-info">
              <p className="status-name">
                {selectedStaff ? `${selectedStaff.name}` : currentUser?.name || t("att.myAttendance")}
              </p>
              <p className="status-sub">
                {selectedStaff?.department || t("att.staffFallback")} · {formatDateDisplay(todayStr)}
              </p>
            </div>
          </div>

          {alreadyCheckedIn && alreadyCheckedOut && (
            <div className="status-badge status-complete">
              <CheckCircle2 size={15} />
              <span>{t("att.completedToday")}</span>
            </div>
          )}
          {alreadyCheckedIn && !alreadyCheckedOut && (
            <div className="status-badge status-progress">
              <CheckCircle2 size={15} />
              <span>{t("att.morningInAt")} {todayRecord?.morningIn} - {t("att.scanEndOut")}</span>
            </div>
          )}
          {!alreadyCheckedIn && (
            <div className="status-badge status-waiting">
              <Clock size={15} />
              <span>{t("att.notCheckedIn")}</span>
            </div>
          )}

          <ol className="att-day-steps" aria-label={t("att.todayAttendance")}>
            {([
              { label: t("att.tlIn"), time: todayRecord?.morningIn, event: "morningIn" },
              { label: t("att.tlLunch"), time: todayRecord?.lunchOut, event: "lunchOut" },
              { label: t("att.tlBack"), time: todayRecord?.afternoonIn, event: "afternoonIn" },
              { label: t("att.tlOut"), time: todayRecord?.endOut, event: "endOut" },
            ] as const).map((step) => {
              const timing = step.time ? getEventTimingStatus(step.event, step.time) : null;
              const timingLabel: Record<"early" | "normal" | "late", string> = {
                early: t("att.timingEarly"),
                normal: t("att.timingNormal"),
                late: t("att.timingLate"),
              };
              return (
                <li
                  key={step.label}
                  className={`att-day-step${step.time ? " is-done" : ""}${timing ? ` att-day-step--${timing}` : ""}`}
                >
                  <span className="att-day-step-dot" aria-hidden="true" />
                  <span className="att-day-step-label">{step.label}</span>
                  <span className="att-day-step-time">{step.time || "—"}</span>
                  {step.time && timing && (
                    <span className={`att-day-step-status att-day-step-status--${timing}`}>
                      {timingLabel[timing]}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="scanner-actions">
          <button
            className="btn quick-checkin"
            type="button"
            onClick={() => handleQuickAttendance("check-in")}
            disabled={busy || checkInComplete}
          >
            <CheckCircle2 size={18} />
            {checkInComplete ? t("att.checkedIn") : t("att.quickCheckIn")}
          </button>
          <button
            className="btn quick-checkout"
            type="button"
            onClick={() => {
              // One button handles every check-out case based on the current time:
              // - 08:00–11:00 (before lunch): early lunch check-out.
              // - before the scheduled end time (5:00 PM): early check-out.
              // - at/after it: a normal quick check-out.
              earlyCheckoutSourceRef.current = "quick";
              if (canEarlyLunchCheckout) {
                setEarlyLunchOpen(true);
              } else if (canEarlyCheckout) {
                setEarlyCheckoutOpen(true);
              } else {
                handleQuickAttendance("check-out");
              }
            }}
            disabled={busy || alreadyCheckedOut}
          >
            <LogOut size={18} />
            {alreadyCheckedOut ? t("att.checkedOut") : t("att.quickCheckOut")}
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => setScannerOpen(true)}
            disabled={busy || (alreadyCheckedIn && alreadyCheckedOut)}
          >
            <Camera size={18} />
            {t("att.scanQrCamera")}
          </button>
          {/* Scan Face — hidden by default with face features (kept, not deleted) */}
          {FACE_FEATURES_ENABLED && (
          <button
            className="btn"
            type="button"
            onClick={() => setFaceScanOpen(true)}
            disabled={busy || (alreadyCheckedIn && alreadyCheckedOut)}
          >
            <ScanFace size={18} />
            {t("att.scanFace")}
          </button>
          )}
          {GALLERY_SCAN_ENABLED && <>
          <button
            className="btn secondary"
            type="button"
            onClick={() => qrImageInputRef.current?.click()}
            disabled={busy || (alreadyCheckedIn && alreadyCheckedOut)}
          >
            <ImageUp size={18} />
            {t("att.scanQrGallery")}
          </button>
          <input
            ref={qrImageInputRef}
            className="sr-only"
            type="file"
            accept="image/*"
            onChange={handleQrImageSelected}
            tabIndex={-1}
          />
          </>}
        </div>

        {/* Late Warning */}
        {!alreadyCheckedIn && isLateNow && (
          <div className="late-warning">
            <span className="late-warning-icon" aria-hidden="true"><Clock size={16} /></span>
            <div>
              <p className="late-warning-title">{lateMinutes > 0 ? `${lateMinutes} ${t("att.minutesLate")}` : t("att.lateCheckIn")}</p>
              <p className="late-warning-sub">{t("att.markedLate")}</p>
            </div>
          </div>
        )}

        {/* Scanning / Submitting Status - only show when action is still pending */}
        {locationChecking && hasScanned && !busy && (
          <div className="scan-status" role="status" aria-live="polite">
            <div className="scan-spinner" />
            <div>
              <p className="scan-status-title">{t("att.verifyingLocation")}</p>
              <p className="scan-status-sub">{t("att.checkingInside")}</p>
            </div>
            <div className="scan-status-bar"><span /></div>
          </div>
        )}
        {busy && (
          <div className="scan-status" role="status" aria-live="polite">
            <div className="scan-spinner" />
            <div>
              <p className="scan-status-title">{t("att.submitting")}</p>
              <p className="scan-status-sub">{t("att.pleaseWait")}</p>
            </div>
            <div className="scan-status-bar"><span /></div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
    <section className="attendance-page">
      {/* Header */}
      <header className="att-header">
        <div className="att-header-content">
          <div className="att-header-badge">
            <QrCode size={16} />
            <span>{t("att.badge")}</span>
          </div>
          <h1 className="att-header-title">{t("att.title")}</h1>
          <p className="att-header-sub">
            {isPrivilegedView
              ? t("att.subBoss")
              : t("att.subScan")}
          </p>
          {isPrivilegedView && (
            <button
              type="button"
              onClick={() => router.push("/dashboard/attendance/qr-display")}
              className="qr-display-link"
            >
              <Monitor size={16} />
              <span>{t("att.qrDisplayStation")}</span>
            </button>
          )}
        </div>
        <div className="att-header-clock">
          <span className="att-clock-top">
            <span className="att-clock-live" aria-hidden="true" />
            <Clock size={14} />
            <span className="clock-label">{t("att.phnomPenh")}</span>
          </span>
          <span className="clock-time">{activeTime}</span>
          <span className="att-clock-date">{formatDateDisplay(todayStr)}</span>
        </div>
      </header>

     <div className="att-layout">
       {/* Main Column — own actions first (primary on mobile), then office QR codes */}
       <div className="att-main">
         {/* Scan Panel for all roles that can track own attendance (staff, intern, hr, super_admin, not_yet_role, boss) */}
         {canTrackOwnAttendance && (
           <div className="att-card">
             <div className="att-card-header">
               <h2 className="att-card-title">
                 <CheckCircle2 size={18} />
                 {t("att.myAttendance")}
               </h2>
               <span className="att-card-badge green">{t("att.alwaysActive")}</span>
             </div>
             {renderOwnScanPanel()}
             <div className="att-card-note">
               <Volume2 size={14} />
               <span>{t("att.soundAlerts")}</span>
             </div>
           </div>
         )}

         {/* Office QR codes — shown to every role */}
         <div className="att-card">
           <div className="att-card-header">
             <h2 className="att-card-title">
               <QrCode size={18} />
               {t("att.officeQrCodes")}
             </h2>
             <span className="att-card-badge green">{t("att.twoQrCodes")}</span>
           </div>
           {renderQrPanel()}
           <div className="att-card-note">
             <Volume2 size={14} />
             <span>{t("att.soundAlerts")}</span>
           </div>
         </div>
       </div>

         {/* Today List — all-staff overview for privileged roles only.
             Regular staff/interns already see their own status + times in
             "My Attendance" above, so showing a one-person "Today
             Attendance" list below it would just duplicate the same info. */}
         {canViewAllStaff && (
         <div className="att-aside">
          <div className="att-card today-list-card">
            <div className="today-list-header">
              <div className="today-list-title-wrap">
                <span className="today-list-icon">
                  <CalendarDays size={18} />
                </span>
                <div className="today-list-heading">
                  <h2 className="today-list-title">{t("att.todayAttendance")}</h2>
                  <p className="today-list-sub">
                    {formatDateDisplay(todayStr)} · {visibleStaff.length} {t("att.staff")}
                  </p>
                </div>
              </div>
            </div>

            {/* The 6 status summary chips are only useful for the all-staff
                (privileged) view. Regular users just see their own current
                status on their single row below. */}
            {canViewAllStaff && (
            <div className="today-list-stats">
              <button
                type="button"
                className={`stat-chip stat-present ${statusFilter === "present" ? "is-active" : ""}`}
                onClick={() => toggleStatusFilter("present")}
                aria-pressed={statusFilter === "present"}
              >
                <span className="stat-dot" />
                <span className="stat-value">{todayStatusCounts.present}</span>
                <span className="stat-label">{t("att.present")}</span>
              </button>
              <button
                type="button"
                className={`stat-chip stat-late ${statusFilter === "late" ? "is-active" : ""}`}
                onClick={() => toggleStatusFilter("late")}
                aria-pressed={statusFilter === "late"}
              >
                <span className="stat-dot" />
                <span className="stat-value">{todayStatusCounts.late}</span>
                <span className="stat-label">{t("att.late")}</span>
              </button>
              <button
                type="button"
                className={`stat-chip stat-absent ${statusFilter === "absent" ? "is-active" : ""}`}
                onClick={() => toggleStatusFilter("absent")}
                aria-pressed={statusFilter === "absent"}
              >
                <span className="stat-dot" />
                <span className="stat-value">{todayStatusCounts.absent}</span>
                <span className="stat-label">{t("att.absent")}</span>
              </button>
              <button
                type="button"
                className={`stat-chip stat-joined ${statusFilter === "joined_event" ? "is-active" : ""}`}
                onClick={() => toggleStatusFilter("joined_event")}
                aria-pressed={statusFilter === "joined_event"}
              >
                <span className="stat-dot" />
                <span className="stat-value">{todayStatusCounts.joinedEvent}</span>
                <span className="stat-label">{t("att.joinedEvent")}</span>
              </button>
              <button
                type="button"
                className={`stat-chip stat-permission ${statusFilter === "on_leave" ? "is-active" : ""}`}
                onClick={() => toggleStatusFilter("on_leave")}
                aria-pressed={statusFilter === "on_leave"}
              >
                <span className="stat-dot" />
                <span className="stat-value">{todayStatusCounts.permission}</span>
                <span className="stat-label">{t("dash.permission")}</span>
              </button>
              <button
                type="button"
                className={`stat-chip stat-incomplete ${statusFilter === "incomplete" ? "is-active" : ""}`}
                onClick={() => toggleStatusFilter("incomplete")}
                aria-pressed={statusFilter === "incomplete"}
              >
                <span className="stat-dot" />
                <span className="stat-value">{todayStatusCounts.incomplete}</span>
                <span className="stat-label">{t("att.incomplete")}</span>
              </button>
            </div>
            )}

            {statusFilter && (
              <div className="today-list-filterbar">
                <span className="today-list-filterbar-text">
                  {filteredStaff.length} {t("att.staff")}
                </span>
                <button type="button" className="today-list-filterbar-clear" onClick={() => setStatusFilter(null)}>
                  <X size={13} />
                  {t("att.clearFilter")}
                </button>
              </div>
            )}

            {filteredStaff.length === 0 ? (
              <div className="today-list-empty">
                <Users size={32} />
                <p>{t("att.noStaff")}</p>
              </div>
            ) : (
              <div className="today-list">
                {filteredStaff.map((staff) => {
                  const record = effectiveRecords.find((r) => r.staffId === staff.id && r.date === todayStr);
                  const status = isDayOff ? "day off" : (record?.status || "absent");
                  const timeline: { label: string; time?: string; timing: "early" | "normal" | "late" | null }[] = [
                    { label: t("att.tlIn"), time: record?.morningIn, timing: getEventTimingStatus("morningIn", record?.morningIn) },
                    { label: t("att.tlLunch"), time: record?.lunchOut, timing: getEventTimingStatus("lunchOut", record?.lunchOut) },
                    { label: t("att.tlBack"), time: record?.afternoonIn, timing: getEventTimingStatus("afternoonIn", record?.afternoonIn) },
                    { label: t("att.tlOut"), time: record?.endOut, timing: getEventTimingStatus("endOut", record?.endOut) },
                  ];
                  const timingLabel: Record<"early" | "normal" | "late", string> = {
                    early: t("att.timingEarly"),
                    normal: t("att.timingNormal"),
                    late: t("att.timingLate"),
                  };
                  const isMe = !!userStaffId && staff.id === userStaffId;
                  return (
                  <article key={staff.id} className={`today-list-item ${statusClass(status)}${isMe ? " is-me" : ""}`}>
                    <div className="today-item-top">
                      <div className="staff-avatar-wrap">
                        {staff.photoUrl ? (
                          <Image
                            src={staff.photoUrl}
                            alt={staff.name}
                            width={40}
                            height={40}
                            className="staff-avatar staff-avatar-photo"
                          />
                        ) : (
                          <span className="staff-avatar avatar">{getStaffInitials(staff.name)}</span>
                        )}
                      </div>
                      <div className="staff-info">
                        <p className="staff-name">
                          {staff.name}
                          {isMe && <span className="today-list-you">{t("att.you")}</span>}
                        </p>
                        <p className="staff-dept">{staff.department || t("att.staffFallback")}</p>
                      </div>
                      <span className={`status-pill ${statusClass(status)}`}>
                        {status === "present" ? t("att.present")
                          : status === "late" ? t("att.late")
                          : status === "absent" ? t("att.absent")
                          : status === "on_leave" ? t("dash.permission")
                          : status === "day off" ? t("att.dayOff")
                          : status === "joined_event" ? t("att.joinedEvent")
                          : status === "incomplete" ? t("att.incomplete")
                          : status}
                      </span>
                    </div>
                      <div className="today-item-timeline">
                        {timeline.map((slot, i) => (
                          <div
                            key={i}
                            className={`timeline-slot ${slot.time ? "filled" : "empty"}`}
                          >
                            <span className="timeline-label">{slot.label}</span>
                            <span className="timeline-time">{slot.time || "—"}</span>
                            {slot.time && slot.timing && (
                              <span className={`timeline-timing timeline-timing--${slot.timing}`}>
                                {timingLabel[slot.timing]}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            <div className="today-list-footer">
              <span className="live-dot" />
              <p className="muted">{t("att.updatedJustNow")}</p>
            </div>
          </div>
        </div>
        )}
      </div>
    </section>
    {scannerOpen && (
      <div className="qr-scanner-modal" role="dialog" aria-modal="true" aria-label="Scan attendance QR">
        <button className="qr-scanner-backdrop" type="button" onClick={closeScanner} aria-label="Close scanner" />
        <div className="qr-scanner-dialog">
          <div className="qr-scanner-header">
            <div>
              <p className="qr-scanner-kicker">{t("att.scannerKicker")}</p>
              <h2 className="qr-scanner-title">{t("att.scannerTitle")}</h2>
            </div>
            <button className="qr-scanner-close" type="button" onClick={closeScanner} aria-label={t("att.cancel")}>
              <X size={20} />
            </button>
          </div>
          <div className="qr-scanner-video-frame">
            <video ref={videoRef} className="qr-scanner-video" muted playsInline autoPlay />
            <div className="qr-scanner-reticle" aria-hidden="true">
              <span className="qr-scanner-scanline" />
            </div>
          </div>
          <canvas ref={canvasRef} className="qr-scanner-canvas" aria-hidden="true" />
          {scannerError ? (
            <div className="alert-box bad">{scannerError}</div>
          ) : (
            <p className="qr-scanner-status" role="status" aria-live="polite">{scannerStatus}</p>
          )}
          <button className="btn secondary qr-scanner-cancel" type="button" onClick={closeScanner}>
            {t("att.cancel")}
          </button>
        </div>
      </div>
    )}
    <FaceScanModal
      open={FACE_FEATURES_ENABLED && faceScanOpen}
      onClose={() => setFaceScanOpen(false)}
      onRequestEarlyCheckout={() => {
        // Face check-out before the scheduled time: show the matching early
        // check-out dialog — early LUNCH for 08:00–12:00 (before a lunch
        // check-out), otherwise the end-of-day early check-out.
        const parts = phnomPenhTime24();
        const nowMin = Number(parts.hour) * 60 + Number(parts.minute);
        const [startH, startM] = WORK_RULES.start.split(":").map(Number);
        const workStart = startH * 60 + startM;
        const earlyLunchEnd = 12 * 60;
        earlyCheckoutSourceRef.current = "FACE";
        if (!todayRecord?.lunchOut && nowMin >= workStart && nowMin < earlyLunchEnd) {
          setEarlyLunchOpen(true);
        } else {
          setEarlyCheckoutOpen(true);
        }
      }}
      onSuccess={async (result) => {
        const eventLabels: Record<string, string> = {
          MORNING_IN: t("dash.morningCheckIn"),
          LUNCH_OUT: t("dash.lunchCheckOut"),
          AFTERNOON_IN: t("dash.afternoonCheckIn"),
          END_OF_DAY_OUT: t("dash.endCheckOut"),
        };
        const eventLabel = eventLabels[result.eventType] || result.eventType;
        const time = new Date(result.scannedAt).toLocaleTimeString("en-US", {
          timeZone: "Asia/Phnom_Penh", hour: "2-digit", minute: "2-digit", second: "2-digit",
        });

        if (result.eventType === "MORNING_IN" && result.status === "late") {
          playSound("checkin-late");
        } else if (result.eventType === "END_OF_DAY_OUT") {
          playSound("checkout");
        } else {
          playSound("checkin-ontime");
        }

        // Update Today Attendance immediately (optimistic patch + background refresh in parallel).
        applyOptimisticAttendance(result.eventType, result.scannedAt, result.status);
        void onRefresh();

        await dialog.show({
          icon: "success",
          title: `${eventLabel} ${t("att.recorded")}`,
          html: `<p style="font-size:1rem;margin:0.3rem 0;"><strong>${currentUser?.name}</strong></p>
                 <p>${t("att.event")}: <strong>${eventLabel}</strong></p>
                 <p>${t("att.time")}: <strong>${time}</strong></p>
                 <p style="color:#087f5b;font-weight:600;">${result.message}</p>`,
          confirmButtonColor: "#086444",
          timer: 3000,
          timerProgressBar: true,
        });

      }}
    />
    <EarlyCheckoutModal
      open={earlyCheckoutOpen}
      onClose={() => setEarlyCheckoutOpen(false)}
      onSubmit={async (reason) => {
        const result = await handleEarlyCheckoutSubmit(
          reason,
          earlyCheckoutSourceRef.current,
          "end-of-day",
        );
        if (result.ok && earlyCheckoutSourceRef.current === "qr") {
          clearPendingScan();
        }
        return result;
      }}
    />
    <EarlyCheckoutModal
      open={earlyLunchOpen}
      onClose={() => setEarlyLunchOpen(false)}
      mode="lunch"
      onSubmit={async (reason) => {
        const result = await handleEarlyCheckoutSubmit(
          reason,
          earlyCheckoutSourceRef.current,
          "lunch",
        );
        if (result.ok && earlyCheckoutSourceRef.current === "qr") {
          clearPendingScan();
        }
        return result;
      }}
    />
    {posterPreview && (
      <QrPosterPreview
        blob={posterPreview.blob}
        filename={posterPreview.filename}
        onClose={() => setPosterPreview(null)}
      />
    )}
    </>
  );
}
