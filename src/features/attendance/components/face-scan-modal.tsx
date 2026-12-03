// src/features/attendance/components/face-scan-modal.tsx
// Face-scan attendance modal — modern professional UI.
//
// Flow:
//   1. The employee opens the modal from the attendance screen.
//   2. FaceCamera shows the live framing guide and auto-captures as soon as the
//      face is framed correctly — no button press and no liveness challenges
//      (blink / turn / smile) are required.
//   3. On capture, the browser turns the still frame into a 128-D face
//      descriptor using the face-api.js models in
//      `public/models/face-recognition/`.
//   4. The descriptor is POSTed to /api/v1/face/attendance, which verifies it
//      against the employee's encrypted FaceProfile template and records ONE
//      attendance event for the current time window (method = FACE).
//
// The raw camera image never leaves the device — only the numeric descriptor is
// sent, and it is encrypted at rest server-side.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  Loader2,
  ScanFace,
  TriangleAlert,
  X,
} from "lucide-react";
import FaceCamera from "@/features/attendance/components/face-camera";
import {
  detectFaceDescriptorFromBlob,
  loadFaceRecognitionModels,
} from "@/lib/face/face-recognition.client";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import { promptAttendanceReason } from "@/features/attendance/utils/promptAttendanceReason";

type ScanPhase =
  | "loading-models"
  | "ready"
  | "processing"
  | "submitting"
  | "confirm-early-checkout"
  | "success"
  | "error";

/** Context returned by the server when an early check-out can be offered. */
type EarlyCheckoutPrompt = {
  scheduledEndOfDay: string;
  localTime: string;
  message: string;
};

/** Format an "HH:MM" 24h schedule time into a friendly 12h label (e.g. "5:00 PM"). */
function formatScheduledTime(value: string): string {
  if (!value) return "";
  const [hourRaw, minuteRaw] = value.split(":");
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return value;
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${String(minute).padStart(2, "0")} ${suffix}`;
}

export type FaceScanSuccess = {
  eventType: string;
  scannedAt: string;
  status: string;
  message: string;
};

export type FaceScanModalProps = {
  open: boolean;
  onClose: () => void;
  /** Called after the server confirms the attendance event was recorded. */
  onSuccess?: (result: FaceScanSuccess) => void | Promise<void>;
  /**
   * Called to record an early check-out once the employee has chosen a reason.
   * Resolves to { ok } so the modal can show a success or inline error state.
   */
  onSubmitEarlyCheckout?: (reason: string) => Promise<{ ok: boolean; message?: string }>;
  /**
   * Called when the face matched but the employee is checking out before the
   * scheduled time. The parent decides which early check-out dialog to show
   * (lunch vs end-of-day) and closes this modal.
   */
  onRequestEarlyCheckout?: () => void;
};

const EVENT_LABEL_KEYS: Record<string, TranslationKey> = {
  MORNING_IN: "dash.morningCheckIn",
  LUNCH_OUT: "dash.lunchCheckOut",
  AFTERNOON_IN: "dash.afternoonCheckIn",
  END_OF_DAY_OUT: "dash.endCheckOut",
};

/** Quick-select reasons for an early check-out (mirrors the early check-out dialog). */
const EARLY_CHECKOUT_REASONS: { value: string; labelKey: TranslationKey }[] = [
  { value: "Personal Emergency", labelKey: "face.reasonPersonalEmergency" },
  { value: "Not Feeling Well", labelKey: "face.reasonNotWell" },
  { value: "Family Matter", labelKey: "face.reasonFamily" },
  { value: "Medical Appointment", labelKey: "face.reasonMedical" },
  { value: "Transport Issue", labelKey: "face.reasonTransport" },
  { value: "Other", labelKey: "face.reasonOther" },
];

const EARLY_CHECKOUT_OTHER = "Other";

// Server-side location validation returns this exact English message. Re-rendered
// through i18n so it follows the active language (see `att.outsideOfficeArea`).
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

export default function FaceScanModal({
  open,
  onClose,
  onSuccess,
  onSubmitEarlyCheckout,
  onRequestEarlyCheckout,
}: FaceScanModalProps) {
  const { t } = useLanguage();
  const [phase, setPhase] = useState<ScanPhase>("loading-models");
  const [modelProgress, setModelProgress] = useState(t("face.initEngine"));
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FaceScanSuccess | null>(null);
  const [earlyCheckoutPrompt, setEarlyCheckoutPrompt] =
    useState<EarlyCheckoutPrompt | null>(null);
  const [checkoutReason, setCheckoutReason] = useState<string | null>(null);
  const [checkoutNote, setCheckoutNote] = useState("");
  const [checkoutStatus, setCheckoutStatus] = useState<
    "idle" | "submitting" | "error"
  >("idle");
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [cameraKey, setCameraKey] = useState(0);

  const modelsLoadedRef = useRef(false);
  const busyRef = useRef(false);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const onSubmitEarlyCheckoutRef = useRef(onSubmitEarlyCheckout);
  onSubmitEarlyCheckoutRef.current = onSubmitEarlyCheckout;
  const onRequestEarlyCheckoutRef = useRef(onRequestEarlyCheckout);
  onRequestEarlyCheckoutRef.current = onRequestEarlyCheckout;

  // Reset state whenever the modal is (re)opened.
  useEffect(() => {
    if (!open) return;
    setResult(null);
    setError(null);
    setEarlyCheckoutPrompt(null);
    setCheckoutReason(null);
    setCheckoutNote("");
    setCheckoutStatus("idle");
    setCheckoutError(null);
    setPhase(modelsLoadedRef.current ? "ready" : "loading-models");
    setCameraKey((key) => key + 1);
  }, [open]);

  // Preload the recognition models so capture is instant once the guide is green.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    (async () => {
      try {
        await loadFaceRecognitionModels((label) => {
          if (!cancelled) setModelProgress(label);
        });
        if (cancelled) return;
        modelsLoadedRef.current = true;
        setPhase((current) => (current === "loading-models" ? "ready" : current));
      } catch (loadError) {
        if (cancelled) return;
        console.error("[face-scan] model load failed:", loadError);
        setError(t("face.loadError"));
        setPhase("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, t]);

  const submitDescriptor = useCallback(async (descriptor: number[], reason?: string) => {
    setPhase("submitting");
    setError(null);

    try {
      const response = await fetch("/api/v1/face/attendance", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ descriptor, location: await getCurrentLocation(), reason }),
      });

      const payload = (await response.json()) as {
        success?: boolean;
        code?: string;
        outcome?: "recorded" | "early_checkout_prompt";
        message?: string;
        data?: {
          eventType?: string;
          scannedAt?: string;
          status?: string;
          scheduledEndOfDay?: string;
          localTime?: string;
        };
      };

      // A late morning OR afternoon check-in needs a reason. Prompt the employee
      // to choose or type one, then resubmit the same descriptor with the reason
      // attached. The afternoon window opens at 13:00 Phnom Penh time.
      if (payload.code === "REASON_REQUIRED") {
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Phnom_Penh",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).formatToParts(new Date());
        const values = Object.fromEntries(parts.map((p) => [p.type, p.value]));
        const isAfternoon = Number(values.hour) * 60 + Number(values.minute) >= 13 * 60;
        const prompted = await promptAttendanceReason(isAfternoon ? "afternoonIn" : "morningIn");
        if (!prompted) {
          setPhase("ready");
          return;
        }
        await submitDescriptor(descriptor, prompted);
        return;
      }

      if (!response.ok || !payload.success || !payload.data) {
        setError(
          payload.message === OUTSIDE_OFFICE_AREA_MESSAGE
            ? t("att.outsideOfficeArea")
            : payload.message ?? t("face.attendanceFailed"),
        );
        setPhase("error");
        return;
      }

      // The face matched but the server offers an early check-out (scan before
      // the scheduled time). Let the parent show the matching early check-out
      // dialog (early lunch vs end-of-day) and close this modal.
      if (payload.outcome === "early_checkout_prompt") {
        if (onRequestEarlyCheckoutRef.current) {
          onRequestEarlyCheckoutRef.current();
          onClose();
          return;
        }
        setEarlyCheckoutPrompt({
          scheduledEndOfDay: payload.data.scheduledEndOfDay ?? "",
          localTime: payload.data.localTime ?? "",
          message:
            payload.message ??
            t("face.earlyPromptDefault"),
        });
        setPhase("confirm-early-checkout");
        return;
      }

      const success: FaceScanSuccess = {
        eventType: payload.data.eventType ?? "",
        scannedAt: payload.data.scannedAt ?? new Date().toISOString(),
        status: payload.data.status ?? "",
        message: payload.message ?? t("att.successDefault"),
      };
      setResult(success);
      setPhase("success");
      await onSuccessRef.current?.(success);
    } catch (submitError) {
      console.error("[face-scan] submit failed:", submitError);
      setError(t("face.serverUnreachable"));
      setPhase("error");
    }
  }, [t]);

  const handleCapture = useCallback(
    async (blob: Blob) => {
      // Guard against double clicks while a descriptor is being generated.
      if (busyRef.current) return;

      if (!modelsLoadedRef.current) {
        setError(t("face.modelsLoading"));
        setPhase("loading-models");
        return;
      }

      busyRef.current = true;
      setPhase("processing");
      setError(null);

      try {
        // 1. Generate the descriptor on-device (the image never leaves the browser).
        const outcome = await detectFaceDescriptorFromBlob(blob);
        if (outcome.ok === true) {
          // 2. Send only the numeric descriptor for server-side verification.
          await submitDescriptor(outcome.face.descriptor);
          return;
        }

        setError(outcome.message);
        setPhase("error");
      } catch (submitError) {
        console.error("[face-scan] capture failed:", submitError);
        setError(t("face.couldNotReadFace"));
        setPhase("error");
      } finally {
        busyRef.current = false;
      }
    },
    [submitDescriptor, t],
  );

  const handleRetake = useCallback(() => {
    if (busyRef.current) return;
    setError(null);
    setResult(null);
    setPhase(modelsLoadedRef.current ? "ready" : "loading-models");
    setCameraKey((key) => key + 1);
  }, []);

  // Record the early check-out once the employee has picked a reason. A reason is
  // mandatory (an "Other" reason requires a typed note), matching the standalone
  // early check-out dialog.
  const handleEarlyCheckoutConfirm = useCallback(async () => {
    if (checkoutStatus === "submitting") return;

    if (!checkoutReason) {
      setCheckoutStatus("error");
      setCheckoutError(t("face.selectReason"));
      return;
    }

    const trimmedNote = checkoutNote.trim();
    if (checkoutReason === EARLY_CHECKOUT_OTHER && !trimmedNote) {
      setCheckoutStatus("error");
      setCheckoutError(t("face.describeReason"));
      return;
    }

    const reason =
      checkoutReason === EARLY_CHECKOUT_OTHER
        ? trimmedNote
        : trimmedNote
          ? `${checkoutReason} — ${trimmedNote}`
          : checkoutReason;

    setCheckoutStatus("submitting");
    setCheckoutError(null);

    try {
      const result = await onSubmitEarlyCheckoutRef.current?.(reason);
      if (result?.ok) {
        onClose();
        return;
      }
      setCheckoutStatus("error");
      setCheckoutError(result?.message || t("att.earlyCheckoutFailed"));
    } catch {
      setCheckoutStatus("error");
      setCheckoutError(t("face.serverUnreachableShort"));
    }
  }, [checkoutStatus, checkoutReason, checkoutNote, onClose, t]);

  if (!open) return null;

  const busy = phase === "processing" || phase === "submitting";
  const eventLabel = result
    ? (EVENT_LABEL_KEYS[result.eventType] ? t(EVENT_LABEL_KEYS[result.eventType]) : result.eventType)
    : "";
  const scannedTime = result
    ? new Date(result.scannedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  const scannedDate = result
    ? new Date(result.scannedAt).toLocaleDateString([], {
        weekday: "short",
        month: "short",
        day: "numeric",
      })
    : "";

  return (
    <div
      className="face-scan-modal"
      role="dialog"
      aria-modal="true"
      aria-label={t("face.ariaTitle")}
    >
      <button
        className="face-scan-backdrop"
        type="button"
        onClick={onClose}
        aria-label={t("face.close")}
      />
      <div className="face-scan-dialog">
        {/* Header */}
        <div className="face-scan-header">
          <div className="face-scan-header-icon">
            <ScanFace size={22} />
          </div>
          <div className="face-scan-header-text">
            <h2 className="face-scan-header-title">{t("face.headerTitle")}</h2>
            <p className="face-scan-header-sub">{t("face.headerSub")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("face.close")}
            className="face-scan-close"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="face-scan-body">
          {phase === "success" && result ? (
            <div className="face-scan-success-panel">
              <div className="face-scan-success-icon">
                <CheckCircle2 size={44} />
              </div>
              <h3 className="face-scan-success-title">{eventLabel || t("att.title")} {t("face.recorded")}</h3>
              <p className="face-scan-success-text">{result.message}</p>
              <div className="face-scan-success-meta">
                <div className="face-scan-success-meta-item">
                  <span className="face-scan-success-meta-label">{t("face.time")}</span>
                  <span className="face-scan-success-meta-value">{scannedTime}</span>
                </div>
                <span className="face-scan-success-meta-divider" />
                <div className="face-scan-success-meta-item">
                  <span className="face-scan-success-meta-label">{t("face.date")}</span>
                  <span className="face-scan-success-meta-value">{scannedDate}</span>
                </div>
              </div>
              <button type="button" onClick={onClose} className="face-scan-primary-button">
                {t("face.done")}
              </button>
            </div>
          ) : phase === "confirm-early-checkout" && earlyCheckoutPrompt ? (
            <div className="face-scan-success-panel">
              <div className="face-scan-success-icon">
                <TriangleAlert size={44} />
              </div>
              <h3 className="face-scan-success-title">{t("face.checkoutEarlyTitle")}</h3>
              <p className="face-scan-success-text">
                {t("face.scheduledEnd")}{" "}
                <strong>{formatScheduledTime(earlyCheckoutPrompt.scheduledEndOfDay)}</strong>.
                {" "}{t("face.currently")} <strong>{earlyCheckoutPrompt.localTime}</strong>.{" "}
                {t("face.chooseReasonCheckout")}
              </p>

              <fieldset
                className="early-checkout-fieldset"
                disabled={checkoutStatus === "submitting"}
                style={{ width: "100%", marginTop: "1rem", textAlign: "left" }}
              >
                <legend className="early-checkout-label">{t("face.reason")}</legend>
                <div className="early-checkout-reasons">
                  {EARLY_CHECKOUT_REASONS.map((option) => {
                    const active = checkoutReason === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={
                          "early-checkout-reason" + (active ? " is-selected" : "")
                        }
                        aria-pressed={active}
                        onClick={() => {
                          setCheckoutReason(option.value);
                          if (checkoutStatus === "error") {
                            setCheckoutStatus("idle");
                            setCheckoutError(null);
                          }
                        }}
                      >
                        <span className="early-checkout-reason-dot">
                          {active ? <Check size={12} strokeWidth={3} /> : null}
                        </span>
                        <span>{t(option.labelKey)}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="early-checkout-note" style={{ width: "100%", textAlign: "left" }}>
                <label
                  className="early-checkout-label"
                  htmlFor="face-early-checkout-note"
                >
                  {checkoutReason === EARLY_CHECKOUT_OTHER
                    ? t("face.tellUsMore")
                    : t("face.addNote")}
                </label>
                <textarea
                  id="face-early-checkout-note"
                  className="early-checkout-textarea"
                  value={checkoutNote}
                  onChange={(event) => {
                    setCheckoutNote(event.target.value);
                    if (checkoutStatus === "error") {
                      setCheckoutStatus("idle");
                      setCheckoutError(null);
                    }
                  }}
                  placeholder={
                    checkoutReason === EARLY_CHECKOUT_OTHER
                      ? t("face.describePlaceholder")
                      : t("face.extraDetailsPlaceholder")
                  }
                  maxLength={500}
                  rows={3}
                  disabled={checkoutStatus === "submitting"}
                />
              </div>

              {checkoutStatus === "error" && checkoutError && (
                <div role="alert" className="early-checkout-error" style={{ width: "100%" }}>
                  <AlertCircle size={16} />
                  <span>{checkoutError}</span>
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  gap: "0.75rem",
                  marginTop: "1.25rem",
                  width: "100%",
                }}
              >
                <button
                  type="button"
                  onClick={onClose}
                  className="face-scan-secondary-button"
                  style={{ flex: 1 }}
                  disabled={checkoutStatus === "submitting"}
                >
                  {t("face.cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleEarlyCheckoutConfirm()}
                  className="face-scan-primary-button"
                  style={{ flex: 1 }}
                  disabled={checkoutStatus === "submitting"}
                >
                  {checkoutStatus === "submitting" ? (
                    <>
                      <Loader2 size={16} className="face-scan-spin-icon" />
                      {t("face.recording")}
                    </>
                  ) : (
                    t("face.confirmEarly")
                  )}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="face-scan-camera-wrap">
                <FaceCamera
                  key={cameraKey}
                  autoStart
                  autoCapture
                  hideCapturedPreview
                  onCapture={handleCapture}
                  onRetake={handleRetake}
                  onError={(message) => {
                    setError(message);
                    setPhase("error");
                  }}
                  title={t("face.frontCamera")}
                />
              </div>

              {phase === "loading-models" && (
                <div className="face-scan-status-row">
                  <Loader2 size={18} className="face-scan-spin-icon" />
                  <span>{modelProgress}</span>
                </div>
              )}

              {busy && (
                <div className="face-scan-status-row">
                  <Loader2 size={18} className="face-scan-spin-icon" />
                  <span>
                    {phase === "processing" ? t("face.readingFace") : t("face.verifyingRecording")}
                  </span>
                </div>
              )}

              {error && (
                <div role="alert" className="face-scan-error-box">
                  <TriangleAlert size={16} />
                  <span>{error}</span>
                </div>
              )}

              {phase === "error" && (
                <button type="button" onClick={handleRetake} className="face-scan-secondary-button">
                  <Camera size={16} />
                  {t("face.tryAgain")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
