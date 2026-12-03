// src/features/attendance/components/face-enrollment-page.tsx
// Face enrolment screen — three-sample capture + on-device descriptor generation.
//
// Flow: allow camera → capture three samples (front, left, right) → the
// face-api.js models in `public/models/face-recognition/` turn each frame into a
// 128-D descriptor → the descriptors are averaged and L2-normalised on the
// device → the combined template is POSTed to /api/v1/face/enroll, which
// encrypts and stores it as the employee's FaceProfile template.
//
// The raw images never leave the device; only the numeric template is sent, and
// it is encrypted at rest server-side with AES-256-GCM.

"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Camera,
  CheckCircle2,
  Loader2,
  RotateCcw,
  ScanFace,
  ShieldCheck,
  SunMedium,
  TriangleAlert,
} from "lucide-react";
import FaceCamera from "@/features/attendance/components/face-camera";
import {
  averageDescriptors,
  detectFaceDescriptorFromBlob,
  loadFaceRecognitionModels,
} from "@/lib/face/face-recognition.client";
import { FACE_RECOGNITION_MODEL_VERSION } from "@/lib/face/face-constants";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";

type EnrollPhase =
  | "loading-models"
  | "ready"
  | "processing"
  | "submitting"
  | "enrolled"
  | "error";

type EnrollmentSample = {
  id: string;
  labelKey: TranslationKey;
  instructionKey: TranslationKey;
};

/**
 * The three samples combined into one template.
 *
 * Angles are deliberately small: a full profile turn changes the descriptor far
 * more than the recognition model expects and makes the averaged template less
 * representative of the employee's frontal appearance.
 */
const ENROLLMENT_SAMPLES: EnrollmentSample[] = [
  {
    id: "front",
    labelKey: "enroll.sampleFront",
    instructionKey: "enroll.instrFront",
  },
  {
    id: "left",
    labelKey: "enroll.sampleLeft",
    instructionKey: "enroll.instrLeft",
  },
  {
    id: "right",
    labelKey: "enroll.sampleRight",
    instructionKey: "enroll.instrRight",
  },
];

const STEPS: { titleKey: TranslationKey; detailKey: TranslationKey }[] = [
  {
    titleKey: "enroll.step1Title",
    detailKey: "enroll.step1Detail",
  },
  {
    titleKey: "enroll.step2Title",
    detailKey: "enroll.step2Detail",
  },
  {
    titleKey: "enroll.step3Title",
    detailKey: "enroll.step3Detail",
  },
  {
    titleKey: "enroll.step4Title",
    detailKey: "enroll.step4Detail",
  },
];

export default function FaceEnrollmentPage() {
  const { t } = useLanguage();
  const [phase, setPhase] = useState<EnrollPhase>("loading-models");
  const [modelProgress, setModelProgress] = useState(t("enroll.initEngine"));
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [enrolledAt, setEnrolledAt] = useState<string | null>(null);
  const [descriptors, setDescriptors] = useState<number[][]>([]);
  const [cameraKey, setCameraKey] = useState(0);
  // Liveness is required once, before the first sample. After it passes, the
  // remaining samples are captured without repeating the check.
  const [livenessDone, setLivenessDone] = useState(false);

  const modelsLoadedRef = useRef(false);
  const descriptorsRef = useRef<number[][]>([]);
  const busyRef = useRef(false);

  const completedSamples = descriptors.length;
  const sampleIndex = Math.min(completedSamples, ENROLLMENT_SAMPLES.length - 1);
  const currentSample = ENROLLMENT_SAMPLES[sampleIndex];
  const isEnrolled = phase === "enrolled";
  const busy = phase === "processing" || phase === "submitting";

  // Preload the recognition models so capture is instant once the guide is green.
  useEffect(() => {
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
        console.error("[face-enrollment] model load failed:", loadError);
        setError(t("enroll.loadError"));
        setPhase("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [t]);

  const resetEnrollment = useCallback(() => {
    if (busyRef.current) return;
    descriptorsRef.current = [];
    setDescriptors([]);
    setError(null);
    setEnrolledAt(null);
    setLivenessDone(false);
    // Remount the camera so it starts fresh for sample 1.
    setCameraKey((key) => key + 1);
    setPhase(modelsLoadedRef.current ? "ready" : "loading-models");
  }, []);

  const submitTemplate = useCallback(async (template: number[]) => {
    setPhase("submitting");
    setError(null);

    try {
      const response = await fetch("/api/v1/face/enroll", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          descriptor: template,
          modelVersion: FACE_RECOGNITION_MODEL_VERSION,
          consentAt: new Date().toISOString(),
        }),
      });

      const payload = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: { enrolledAt?: string | null };
      };

      if (!response.ok || !payload.success) {
        setError(payload.message ?? t("enroll.enrollFailed"));
        setPhase("error");
        return;
      }

      setEnrolledAt(payload.data?.enrolledAt ?? new Date().toISOString());
      setPhase("enrolled");
    } catch (submitError) {
      console.error("[face-enrollment] submit failed:", submitError);
      setError(t("enroll.serverUnreachable"));
      setPhase("error");
    }
  }, [t]);

  const retrySave = useCallback(async () => {
    if (busyRef.current) return;
    if (descriptorsRef.current.length < ENROLLMENT_SAMPLES.length) return;

    busyRef.current = true;
    try {
      const template = averageDescriptors(descriptorsRef.current);
      await submitTemplate(template);
    } catch (averageError) {
      console.error("[face-enrollment] average failed:", averageError);
      setError(t("enroll.combineFailed"));
      setPhase("error");
    } finally {
      busyRef.current = false;
    }
  }, [submitTemplate, t]);

  const handleCapture = useCallback(
    async (blob: Blob) => {
      // Guard against double clicks while a descriptor is being generated.
      if (busyRef.current) return;
      setError(null);

      if (!consent) {
        setError(t("enroll.consentRequired"));
        setPhase("ready");
        return;
      }

      if (!modelsLoadedRef.current) {
        setError(t("enroll.modelsLoading"));
        setPhase("loading-models");
        return;
      }

      busyRef.current = true;
      setPhase("processing");

      try {
        // 1. Generate this sample's descriptor on-device.
        const outcome = await detectFaceDescriptorFromBlob(blob);
        if (!("face" in outcome)) {
          setError(outcome.message);
          setPhase("error");
          return;
        }

        const nextDescriptors = [...descriptorsRef.current, outcome.face.descriptor];
        descriptorsRef.current = nextDescriptors;
        setDescriptors(nextDescriptors);
        // The first successful capture implies liveness already passed (the
        // capture button was gated on it), so later samples skip the check.
        setLivenessDone(true);

        // 2. More samples to capture: remount the camera for the next angle.
        if (nextDescriptors.length < ENROLLMENT_SAMPLES.length) {
          setPhase("ready");
          setCameraKey((key) => key + 1);
          return;
        }

        // 3. All three captured: average + normalise into one template.
        const template = averageDescriptors(nextDescriptors);

        // 4. Submit the template (never the images) for encrypted storage.
        await submitTemplate(template);
      } catch (submitError) {
        console.error("[face-enrollment] submit failed:", submitError);
        setError(t("enroll.serverUnreachable"));
        setPhase("error");
      } finally {
        busyRef.current = false;
      }
    },
    [consent, submitTemplate, t],
  );

  const handleRetake = useCallback(() => {
    if (busyRef.current) return;

    // If all samples were captured but saving failed, a retake must restart the
    // whole enrolment rather than add a fourth descriptor.
    if (descriptorsRef.current.length >= ENROLLMENT_SAMPLES.length) {
      resetEnrollment();
      return;
    }

    setError(null);
    setPhase(modelsLoadedRef.current ? "ready" : "loading-models");
  }, [resetEnrollment]);

  return (
    <section className="face-enrollment-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">{t("enroll.eyebrow")}</p>
          <h1 className="page-title">{t("enroll.title")}</h1>
          <p className="page-subtitle">
            {t("enroll.subtitle")}
          </p>
        </div>
        <div className="metric-chip">
          <span className="metric-value">
            {isEnrolled
              ? t("enroll.enrolledBadge")
              : `${t("enroll.sample")} ${Math.min(completedSamples + 1, ENROLLMENT_SAMPLES.length)} ${t("enroll.of")} ${ENROLLMENT_SAMPLES.length}`}
          </span>
          <span className="muted" style={{ margin: 0, fontSize: "0.7rem" }}>
            {t("enroll.cameraRecognition")}
          </span>
        </div>
      </header>

      <div className="face-enrollment-layout">
        <div className="card face-enrollment-camera-card">
          {isEnrolled ? (
            <div style={styles.successPanel}>
              <CheckCircle2 size={44} />
              <h2 style={styles.successTitle}>{t("enroll.successTitle")}</h2>
              <p style={styles.successText}>
                {t("enroll.successText")}
              </p>
              {enrolledAt && (
                <p className="muted" style={{ margin: 0 }}>
                  {t("enroll.enrolledAt")} {new Date(enrolledAt).toLocaleTimeString()}
                </p>
              )}
              <button
                type="button"
                onClick={resetEnrollment}
                style={styles.secondaryButton}
              >
                <RotateCcw size={16} />
                {t("enroll.enrolAgain")}
              </button>
            </div>
          ) : (
            <>
              <FaceCamera
                key={cameraKey}
                autoStart
                requireLiveness={!livenessDone}
                hideCapturedPreview
                onCapture={handleCapture}
                onRetake={handleRetake}
                onError={(message) => setError(message)}
                title={`${t("enroll.frontCameraSample")} ${Math.min(completedSamples + 1, ENROLLMENT_SAMPLES.length)}`}
              />

              {/* Consent gate — required before a template is stored. */}
              <label className="face-enrollment-consent">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                  disabled={busy}
                />
                <span>
                  {t("enroll.consent")}
                </span>
              </label>
            </>
          )}
        </div>

        <aside className="face-enrollment-aside">
          {/* Action buttons at the top for easy access */}
          {!isEnrolled && completedSamples > 0 && !busy && (
            <button
              type="button"
              onClick={resetEnrollment}
              style={styles.secondaryButton}
            >
              <RotateCcw size={16} />
              {t("enroll.startOver")}
            </button>
          )}

          {phase === "error" && completedSamples >= ENROLLMENT_SAMPLES.length && (
            <button
              type="button"
              onClick={() => void retrySave()}
              style={styles.secondaryButton}
            >
              <RotateCcw size={16} />
              {t("enroll.retrySaving")}
            </button>
          )}

          {/* Sample progress */}
          {!isEnrolled && (
            <div className="card">
              <h2 className="section-title">{t("enroll.samples")}</h2>
              <div style={styles.sampleRow}>
                {ENROLLMENT_SAMPLES.map((sample, index) => {
                  const done = index < completedSamples;
                  const active = index === sampleIndex && !busy;

                  return (
                    <div
                      key={sample.id}
                      style={{
                        ...styles.sampleChip,
                        ...(done
                          ? styles.sampleChipDone
                          : active
                            ? styles.sampleChipActive
                            : {}),
                      }}
                    >
                      <span style={styles.sampleNumber}>
                        {done ? <CheckCircle2 size={14} /> : index + 1}
                      </span>
                      <span>{t(sample.labelKey)}</span>
                    </div>
                  );
                })}
              </div>
              <p className="muted" style={{ margin: "0.65rem 0 0" }}>
                {phase === "processing"
                  ? `${t("enroll.readingSample")} ${Math.min(completedSamples + 1, ENROLLMENT_SAMPLES.length)}…`
                  : phase === "submitting"
                    ? t("enroll.combiningEncrypting")
                    : completedSamples >= ENROLLMENT_SAMPLES.length
                      ? t("enroll.allCaptured")
                      : t(currentSample.instructionKey)}
              </p>
            </div>
          )}

          {/* How it works */}
          <div className="card">
            <h2 className="section-title">{t("enroll.howItWorks")}</h2>
            <div className="flow-steps">
              {STEPS.map((step, index) => (
                <div className="flow-step" key={step.titleKey}>
                  <span className="flow-step-number">{index + 1}</span>
                  <div>
                    <p className="item-title">{t(step.titleKey)}</p>
                    <p className="muted" style={{ margin: "0.15rem 0 0" }}>
                      {t(step.detailKey)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Status */}
          <div className="card">
            <h2 className="section-title">{t("enroll.statusTitle")}</h2>
            {isEnrolled ? (
              <div className="face-enrollment-captured">
                <CheckCircle2 size={18} />
                <div>
                  <p className="item-title">{t("enroll.faceEnrolled")}</p>
                  <p className="muted" style={{ margin: "0.15rem 0 0" }}>
                    {t("enroll.canNowRecord")}
                    {enrolledAt ? ` · ${new Date(enrolledAt).toLocaleTimeString()}` : ""}
                  </p>
                </div>
              </div>
            ) : busy ? (
              <div className="face-enrollment-captured">
                <Loader2 size={18} className="spin" />
                <div>
                  <p className="item-title">
                    {phase === "processing" ? t("enroll.readingFace") : t("enroll.savingSecurely")}
                  </p>
                  <p className="muted" style={{ margin: "0.15rem 0 0" }}>
                    {phase === "processing"
                      ? t("enroll.generatingDescriptor")
                      : t("enroll.combiningTemplate")}
                  </p>
                </div>
              </div>
            ) : phase === "loading-models" ? (
              <div className="face-enrollment-captured">
                <Loader2 size={18} className="spin" />
                <div>
                  <p className="item-title">{t("enroll.preparing")}</p>
                  <p className="muted" style={{ margin: "0.15rem 0 0" }}>
                    {modelProgress}
                  </p>
                </div>
              </div>
            ) : (
              <div className="face-enrollment-empty">
                <ScanFace size={18} />
                <div>
                  <p className="item-title">
                    {phase === "error" ? t("enroll.actionNeeded") : t("enroll.notEnrolledYet")}
                  </p>
                  <p className="muted" style={{ margin: "0.15rem 0 0" }}>
                    {phase === "error"
                      ? t("enroll.followMessage")
                      : `${t("enroll.captureSample")} ${Math.min(completedSamples + 1, ENROLLMENT_SAMPLES.length)} ${t("enroll.of")} ${ENROLLMENT_SAMPLES.length}.`}
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div role="alert" className="alert-box bad" style={{ marginTop: "0.75rem" }}>
                <TriangleAlert size={16} />
                <span>{error}</span>
              </div>
            )}
          </div>

          <div className="card">
            <h2 className="section-title">{t("enroll.tipsTitle")}</h2>
            <ul className="face-enrollment-tips">
              <li>
                <SunMedium size={15} />
                {t("enroll.tipLight")}
              </li>
              <li>
                <Camera size={15} />
                {t("enroll.tipEyeLevel")}
              </li>
              <li>
                <ScanFace size={15} />
                {t("enroll.tipRemove")}
              </li>
            </ul>
          </div>

          <div className="alert-box face-enrollment-notice">
            <ShieldCheck size={16} />
            <span>
              {t("enroll.notice")}
            </span>
          </div>
        </aside>
      </div>
    </section>
  );
}

const styles: Record<string, CSSProperties> = {
  successPanel: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.75rem",
    minHeight: 420,
    padding: "2rem 1.5rem",
    textAlign: "center",
    color: "var(--ink)",
  },
  successTitle: {
    margin: 0,
    fontSize: "1.4rem",
    fontWeight: 800,
  },
  successText: {
    margin: 0,
    maxWidth: 420,
    lineHeight: 1.55,
    color: "var(--muted)",
  },
  sampleRow: {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: "0.5rem",
  },
  sampleChip: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.4rem",
    padding: "0.55rem 0.4rem",
    borderRadius: 12,
    // Longhand border properties so the state variants can override
    // `borderColor` without conflicting with a shorthand `border`.
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "var(--line)",
    background: "var(--surface-2)",
    color: "var(--muted)",
    fontSize: "0.82rem",
    fontWeight: 700,
  },
  sampleChipActive: {
    borderColor: "#a7f3d0",
    background: "#ecfdf5",
    color: "#047857",
  },
  sampleChipDone: {
    borderColor: "#a7f3d0",
    background: "#ecfdf5",
    color: "#047857",
  },
  sampleNumber: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 20,
    height: 20,
    borderRadius: "50%",
    background: "rgba(4, 120, 87, 0.12)",
    fontSize: "0.72rem",
    fontWeight: 800,
  },
  secondaryButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.4rem",
    alignSelf: "stretch",
    width: "100%",
    padding: "0.55rem 0.85rem",
    borderRadius: 10,
    border: "1.5px solid var(--line)",
    background: "var(--surface)",
    color: "var(--ink)",
    fontSize: "0.8rem",
    fontWeight: 700,
    cursor: "pointer",
    transition: "all 150ms ease",
    boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
  },
  primaryLink: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.4rem",
    alignSelf: "stretch",
    width: "100%",
    padding: "0.55rem 0.85rem",
    borderRadius: 10,
    background: "linear-gradient(135deg, #086444, #0a8a5a)",
    color: "#ffffff",
    fontSize: "0.8rem",
    fontWeight: 700,
    textDecoration: "none",
    cursor: "pointer",
    transition: "all 150ms ease",
    boxShadow: "0 4px 12px rgba(8, 100, 68, 0.3)",
  },
};