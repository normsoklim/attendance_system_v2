// src/features/attendance/components/face-camera.tsx
// Phase 2 — Mobile face camera + real-time face detection.
//
// Responsibilities (browser only):
//   • Ask for camera permission and open the front camera.
//   • Run MediaPipe FaceDetector on the live video stream.
//   • Check face presence, position, size and image brightness.
//   • Enable the capture button only when the framing is acceptable.
//   • Hand a temporary JPEG Blob back to the caller.
//
// This component does NOT identify the employee and does NOT enrol anything.
// When `requireLiveness` is set it runs the Phase 6 active-liveness challenges
// (blink / turn / smile) and only enables capture once they pass. Identity
// verification (Phase 5) and any server-authoritative anti-spoofing stay on the
// backend.

"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type {
  Detection,
  FaceDetector,
  FaceLandmarker,
} from "@mediapipe/tasks-vision";

import LivenessChallengePanel from "@/components/face/LivenessChallenge";
import {
  closeFaceLandmarker,
  createFaceLandmarker,
  installMediaPipeLogFilter,
} from "@/lib/face/landmarker";
import { generateLivenessChallenges } from "@/lib/face/liveness-challenges";
import {
  createLivenessController,
  type LivenessController,
} from "@/lib/face/liveness-controller";
import type { LivenessChallenge } from "@/types/liveness";
import { drawFaceLandmarks } from "@/lib/face/draw-landmarks";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";

type Translate = (key: TranslationKey) => string;

// Self-hosted MediaPipe vision runtime. These files ship with the installed
// @mediapipe/tasks-vision@1.2.3 package and are copied into `public/wasm/`, so
// the WASM loader always matches the JS bundle and no third-party CDN is used.
// FilesetResolver appends the correct filenames (vision_wasm_internal.*) itself.
const MEDIAPIPE_WASM_BASE = "/wasm";

const FACE_DETECTOR_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";

// ── Tunables (initial UI checks — calibrate on real employee devices) ────────
// ~30fps — matches the face-login tracker so the landmark overlay and framing
// guide move smoothly instead of at the old ~15fps.
const DETECTION_INTERVAL_MS = 33;
const BRIGHTNESS_INTERVAL_MS = 600; // sample brightness ~1.6 times per second
const MIN_DETECTION_CONFIDENCE = 0.65;

const FACE_WIDTH_MIN_RATIO = 0.22; // face must be at least 22% of frame width
const FACE_WIDTH_MAX_RATIO = 0.65; // …and at most 65%
const CENTER_X_MIN = 0.3; // mirrored centre X lower bound
const CENTER_X_MAX = 0.7; // mirrored centre X upper bound
const CENTER_Y_MIN = 0.25;
const CENTER_Y_MAX = 0.75;

const BRIGHTNESS_MIN = 45; // 0–255 mean luma
const BRIGHTNESS_MAX = 235;

const CAPTURE_QUALITY = 0.9;

// ── Types ───────────────────────────────────────────────────────────────────

type CameraPhase = "idle" | "starting" | "active" | "error";

type LightingState = "unknown" | "good" | "dark" | "bright";

type FramingChecks = {
  faceFound: boolean;
  centered: boolean;
  sized: boolean;
  lighting: boolean;
};

const EMPTY_CHECKS: FramingChecks = {
  faceFound: false,
  centered: false,
  sized: false,
  lighting: false,
};

export type FaceCameraProps = {
  /** Called with a JPEG Blob of the captured (unmirrored) camera frame. */
  onCapture?: (image: Blob) => void;
  /** Called whenever the capture preview is dismissed (retake). */
  onRetake?: () => void;
  /** Optional label shown above the preview. */
  title?: string;
  /**
   * Start the camera automatically when the component mounts.
   *
   * Used by the three-sample enrolment flow, which remounts the camera for each
   * sample so the employee does not have to press "Start camera" every time.
   */
  autoStart?: boolean;
  /** Called when the camera cannot start or a capture fails. */
  onError?: (message: string) => void;
  /**
   * Require the employee to complete the active-liveness challenges before the
   * capture button is enabled. Off by default so the enrolment flow (which only
   * captures samples) does not pay the liveness cost.
   */
  requireLiveness?: boolean;
  /**
   * Automatically capture once the active-liveness check passes. Used by the
   * attendance check-in / check-out flow so the employee does not have to press
   * Capture manually after a successful liveness check.
   */
  autoCaptureOnLiveness?: boolean;
  /**
   * Automatically capture as soon as the face is framed correctly (faceReady),
   * without requiring a manual Capture press or any liveness challenge. Used by
   * the attendance face-scan flow for a hands-free check-in / check-out.
   */
  autoCapture?: boolean;
  /**
   * Do not render the captured still image after a successful capture. Instead a
   * neutral "captured" placeholder is shown so the employee's face is never
   * displayed back to them. Used by the attendance face-scan flow.
   */
  hideCapturedPreview?: boolean;
};

// ── Helpers ─────────────────────────────────────────────────────────────────

function describeCameraError(error: unknown, t: Translate): string {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name?: unknown }).name)
      : "";

  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return t("cam.errDenied");
    case "NotFoundError":
    case "DevicesNotFoundError":
      return t("cam.errNotFound");
    case "NotReadableError":
    case "TrackStartError":
      return t("cam.errNotReadable");
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return t("cam.errOverconstrained");
    case "SecurityError":
      return t("cam.errSecurity");
    default:
      return error instanceof Error && error.message
        ? error.message
        : t("cam.errGeneric");
  }
}

function isSecureCameraContext(): boolean {
  if (typeof window === "undefined") return false;
  if (!window.isSecureContext) return false;
  return !!navigator.mediaDevices?.getUserMedia;
}

function waitForVideoMetadata(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 1 && video.videoWidth > 0) return Promise.resolve();

  return new Promise<void>((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      video.removeEventListener("loadedmetadata", finish);
      video.removeEventListener("error", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 4000);
    video.addEventListener("loadedmetadata", finish);
    video.addEventListener("error", finish);
  });
}

/** Coarse mean-luma sample of the current frame (0–255), or null on failure. */
function sampleBrightness(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
): number | null {
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;

    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);

    let total = 0;
    for (let i = 0; i < data.length; i += 4) {
      // Rec. 601 luma approximation.
      total += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    return total / (data.length / 4);
  } catch (error) {
    console.warn("[face-camera] brightness sampling failed:", error);
    return null;
  }
}

// ── Component ───────────────────────────────────────────────────────────────

export default function FaceCamera({
  onCapture,
  onRetake,
  title,
  autoStart = false,
  requireLiveness = false,
  autoCaptureOnLiveness = false,
  autoCapture = false,
  hideCapturedPreview = false,
  onError,
}: FaceCameraProps) {
  const { t } = useLanguage();
  const resolvedTitle = title ?? t("cam.defaultTitle");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const detectorRef = useRef<FaceDetector | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationRef = useRef<number | null>(null);
  const brightnessCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastInferenceRef = useRef(0);
  const lastBrightnessRef = useRef(0);
  // Tracks the last processed video frame timestamp so inference runs once per
  // new frame (avoids redundant work and keeps tracking smooth).
  const lastVideoTimeRef = useRef(-1);
  // Mirrors `faceReady` for the animation loop, which closes over a stale value.
  const faceReadyRef = useRef(false);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);
  const capturedUrlRef = useRef<string | null>(null);
  const lightingRef = useRef<LightingState>("unknown");
  const startingRef = useRef(false);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const livenessControllerRef = useRef<LivenessController | null>(null);
  // Mirrors `livenessPassed` for the animation loop, which closes over a stale
  // state value otherwise.
  const livenessPassedRef = useRef(false);
  // Keep the latest callback in a ref so `startCamera` stays stable and the
  // autoStart effect does not re-run on every parent render.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const [phase, setPhase] = useState<CameraPhase>("idle");
  const [message, setMessage] = useState(t("cam.startPrompt"));
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [checks, setChecks] = useState<FramingChecks>(EMPTY_CHECKS);
  const [faceReady, setFaceReady] = useState(false);
  // Whether the live MediaPipe framing guide is available. When the model can't
  // be loaded (e.g. the CDN is blocked on a restricted network) we fall back to
  // manual capture and let the on-device face-api models validate the face.
  const [detectionAvailable, setDetectionAvailable] = useState(true);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [capturedSize, setCapturedSize] = useState<number | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [challenges, setChallenges] = useState<LivenessChallenge[]>([]);
  const [challengeIndex, setChallengeIndex] = useState(0);
  const [livenessPassed, setLivenessPassed] = useState(false);
  const [livenessError, setLivenessError] = useState<string | null>(null);
  // Whether an automatic capture (triggered after liveness passes) is in flight.
  const [autoCapturing, setAutoCapturing] = useState(false);
  // Armed once when liveness passes; consumed when the auto-capture is attempted
  // so it cannot re-arm and loop on the same liveness session.
  const autoCapturePendingRef = useRef(false);
  // Holds the pending auto-capture timer so a re-render (e.g. autoCapturing
  // toggling) does not cancel it before it fires. Cleared on unmount only.
  const autoCaptureTimerRef = useRef<number | null>(null);
  const captureFaceRef = useRef<((force?: boolean) => void) | null>(null);

  const cameraActive = phase === "active";

  // ── Teardown ──────────────────────────────────────────────────────────────
  const releaseResources = useCallback(() => {
    runningRef.current = false;

    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    if (detectorRef.current) {
      try {
        detectorRef.current.close();
      } catch {
        // Ignore double-close errors from MediaPipe.
      }
      detectorRef.current = null;
    }

    if (landmarkerRef.current) {
      closeFaceLandmarker(landmarkerRef.current);
      landmarkerRef.current = null;
    }
  }, []);

  // ── Liveness ────────────────────────────────────────────────────────────────
  const resetLiveness = useCallback(() => {
    livenessControllerRef.current = null;
    livenessPassedRef.current = false;
    setChallenges([]);
    setChallengeIndex(0);
    setLivenessPassed(false);
    setLivenessError(null);
  }, []);

  const startLivenessCheck = useCallback(() => {
    if (!requireLiveness) return;
    const newChallenges = generateLivenessChallenges();
    livenessControllerRef.current = createLivenessController(newChallenges);
    livenessPassedRef.current = false;
    setChallenges(newChallenges);
    setChallengeIndex(0);
    setLivenessPassed(false);
    setLivenessError(null);
  }, [requireLiveness]);

  const stopCamera = useCallback(() => {
    releaseResources();
    resetLiveness();
    // Clear canvas when stopping camera
    if (canvasRef.current) {
      const context = canvasRef.current.getContext("2d");
      context?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
    if (!mountedRef.current) return;
    setPhase("idle");
    setFaceReady(false);
    setChecks(EMPTY_CHECKS);
    lightingRef.current = "unknown";
    setMessage(t("cam.stopped"));
  }, [releaseResources, resetLiveness, t]);

  // ── Frame evaluation (presence / position / size / lighting) ──────────────
  const evaluateFrame = useCallback(
    (detections: Detection[], video: HTMLVideoElement, now: number) => {
      if (!mountedRef.current) return;

      // Brightness is sampled on a slower cadence — it is a coarse hint only.
      if (now - lastBrightnessRef.current >= BRIGHTNESS_INTERVAL_MS) {
        lastBrightnessRef.current = now;

        let canvas = brightnessCanvasRef.current;
        if (!canvas) {
          canvas = document.createElement("canvas");
          canvas.width = 32;
          canvas.height = 24;
          brightnessCanvasRef.current = canvas;
        }

        const sample = sampleBrightness(video, canvas);
        if (sample !== null) {
          const nextLighting: LightingState =
            sample < BRIGHTNESS_MIN
              ? "dark"
              : sample > BRIGHTNESS_MAX
                ? "bright"
                : "good";
          lightingRef.current = nextLighting;
        }
      }

      const lightingOk = lightingRef.current === "good";

      if (detections.length === 0) {
        setFaceReady(false);
        setChecks({ ...EMPTY_CHECKS, lighting: lightingOk });
        setMessage(t("cam.noFaceGuide"));
        return;
      }

      if (detections.length > 1) {
        setFaceReady(false);
        setChecks({ ...EMPTY_CHECKS, lighting: lightingOk });
        setMessage(t("cam.multipleFaces"));
        return;
      }

      const face = detections[0];
      const box = face.boundingBox;
      const score = face.categories?.[0]?.score ?? 0;

      if (!box) {
        setFaceReady(false);
        setChecks({ ...EMPTY_CHECKS, lighting: lightingOk });
        setMessage(t("cam.positionGuide"));
        return;
      }

      // The preview is mirrored with CSS, so mirror the X axis back.
      const centerX = 1 - (box.originX + box.width / 2) / video.videoWidth;
      const centerY = (box.originY + box.height / 2) / video.videoHeight;
      const widthRatio = box.width / video.videoWidth;

      const centered =
        centerX >= CENTER_X_MIN &&
        centerX <= CENTER_X_MAX &&
        centerY >= CENTER_Y_MIN &&
        centerY <= CENTER_Y_MAX;

      const sized =
        widthRatio >= FACE_WIDTH_MIN_RATIO && widthRatio <= FACE_WIDTH_MAX_RATIO;

      setChecks({ faceFound: true, centered, sized, lighting: lightingOk });

      if (score < MIN_DETECTION_CONFIDENCE) {
        setFaceReady(false);
        setMessage(t("cam.unclear"));
        return;
      }

      if (!sized) {
        setFaceReady(false);
        setMessage(
          widthRatio < FACE_WIDTH_MIN_RATIO
            ? t("cam.moveCloser")
            : t("cam.moveFarther"),
        );
        return;
      }

      if (!centered) {
        setFaceReady(false);
        setMessage(t("cam.moveCentre"));
        return;
      }

      if (!lightingOk) {
        setFaceReady(false);
        setMessage(
          lightingRef.current === "dark"
            ? t("cam.tooDark")
            : t("cam.tooBright"),
        );
        return;
      }

      setFaceReady(true);
      setMessage(t("cam.ready"));
    },
    [t],
  );

  // ── Detection loop ────────────────────────────────────────────────────────
  //
  // Runs at ~30fps and only on a NEW video frame (guarded by
  // `video.currentTime`), matching the smooth face-login tracker. Each frame:
  //   1. the BlazeFace detector updates the framing guide (position/size/light),
  //   2. the FaceLandmarker produces the landmark overlay (drawn every frame)
  //      and, when liveness is required, feeds the active-liveness controller.
  const detectFace = useCallback(
    function loop() {
      if (!runningRef.current) return;

      const video = videoRef.current;
      const detector = detectorRef.current;
      const landmarker = landmarkerRef.current;

      // Keep rendering while either model is available. When liveness is
      // required, the FaceLandmarker alone can drive the loop even if the
      // framing detector failed to load.
      if (!video || (!detector && !landmarker)) {
        animationRef.current = requestAnimationFrame(loop);
        return;
      }

      const now = performance.now();

      // Only run inference on a new frame, at ~30fps, so tracking stays smooth
      // without wasting work re-processing the same frame.
      if (
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0 &&
        video.currentTime !== lastVideoTimeRef.current &&
        now - lastInferenceRef.current >= DETECTION_INTERVAL_MS
      ) {
        lastVideoTimeRef.current = video.currentTime;
        lastInferenceRef.current = now;

        // 1. Framing guide (position / size / lighting checks).
        if (detector) {
          try {
            const result = detector.detectForVideo(video, now);
            evaluateFrame(result.detections ?? [], video, now);
          } catch (error) {
            console.error("[face-camera] detection failed:", error);
          }
        }

        // 2. Face landmarks — drives the smooth overlay and active-liveness.
        if (landmarker) {
          try {
            const landmarkerResult = landmarker.detectForVideo(video, now);

            // Active-liveness: feed the SAME frame + timestamp into the
            // controller (no second stream, no second animation loop).
            if (
              requireLiveness &&
              livenessControllerRef.current &&
              !livenessPassedRef.current
            ) {
              const progress =
                livenessControllerRef.current.processFrame(landmarkerResult);
              setChallengeIndex(progress.currentIndex);

              if (progress.completed) {
                livenessPassedRef.current = true;
                setLivenessPassed(true);
              }
            }

            // Draw the landmark overlay every frame for smooth tracking.
            const canvas = canvasRef.current;
            if (canvas) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              if (landmarkerResult.faceLandmarks.length > 0) {
                drawFaceLandmarks(
                  canvas,
                  landmarkerResult.faceLandmarks[0],
                  faceReadyRef.current,
                );
              } else {
                const context = canvas.getContext("2d");
                context?.clearRect(0, 0, canvas.width, canvas.height);
              }
            }
          } catch (error) {
            console.error("[face-camera] landmark inference failed:", error);
          }
        }
      }

      animationRef.current = requestAnimationFrame(loop);
    },
    [evaluateFrame, requireLiveness],
  );

  // ── Camera start ──────────────────────────────────────────────────────────
  const startCamera = useCallback(async () => {
    if (runningRef.current || startingRef.current) return;
    startingRef.current = true;

    setErrorMessage(null);
    setCapturedUrl(null);
    setCapturedSize(null);
    setFaceReady(false);
    setChecks(EMPTY_CHECKS);
    resetLiveness();
    setPhase("starting");
    setMessage(t("cam.requestingPermission"));

    if (!isSecureCameraContext()) {
      startingRef.current = false;
      setPhase("error");
      const message = t("cam.secureContext");
      setErrorMessage(message);
      onErrorRef.current?.(message);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: "user",
          width: { ideal: 480 },
          height: { ideal: 360 },
        },
      });

      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;

      const video = videoRef.current;
      if (!video) throw new Error(t("cam.previewUnavailable"));

      video.srcObject = stream;
      await video.play();
      await waitForVideoMetadata(video);

      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      setMessage(t("cam.loadingDetector"));

      // Silence MediaPipe/TFLite's benign "Created … delegate" INFO lines before
      // any MediaPipe runtime is loaded (covers both the detector and landmarker).
      installMediaPipeLogFilter();

      // The live framing guide uses a MediaPipe model fetched from a CDN. On
      // restricted networks that download can fail; the camera itself still
      // works, so instead of hard-failing we fall back to manual capture and let
      // the on-device face-api models validate the face when it is captured.
      let detector: FaceDetector | null = null;
      try {
        // Load the self-hosted MediaPipe vision bundle from /public so Next.js does
        // not split it into a failing async client chunk (ChunkLoadError on
        // vision_bundle.mjs).
        const { FilesetResolver, FaceDetector: FaceDetectorCtor } = await import("../../../lib/face/mediapipe/vision_bundle.mjs");

        const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_BASE);

        const options = {
          baseOptions: {
            modelAssetPath: FACE_DETECTOR_MODEL,
            delegate: "GPU" as const,
          },
          runningMode: "VIDEO" as const,
          minDetectionConfidence: MIN_DETECTION_CONFIDENCE,
        };

        try {
          detector = await FaceDetectorCtor.createFromOptions(vision, options);
        } catch (gpuError) {
          console.warn(
            "[face-camera] GPU delegate unavailable, falling back to CPU:",
            gpuError,
          );
          detector = await FaceDetectorCtor.createFromOptions(vision, {
            ...options,
            baseOptions: { modelAssetPath: FACE_DETECTOR_MODEL, delegate: "CPU" },
          });
        }
      } catch (modelError) {
        console.warn(
          "[face-camera] live face detection model unavailable, falling back to manual capture:",
          modelError,
        );
        detector = null;
      }

      // Face-landmark model (self-hosted). Always loaded so the landmark overlay
      // tracks smoothly in BOTH the attendance and enrolment flows — matching the
      // face-login experience — and to drive active-liveness when it is required.
      setMessage(requireLiveness ? t("cam.loadingLiveness") : t("cam.loadingTracker"));
      let landmarker: FaceLandmarker | null = null;
      try {
        landmarker = await createFaceLandmarker();
      } catch (livenessModelError) {
        console.error(
          "[face-camera] face landmark model unavailable:",
          livenessModelError,
        );
        landmarker = null;
      }

      if (!mountedRef.current) {
        detector?.close();
        closeFaceLandmarker(landmarker);
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      setPhase("active");

      if (detector) {
        detectorRef.current = detector;
        setDetectionAvailable(true);
      } else {
        setDetectionAvailable(false);
      }

      if (landmarker) {
        landmarkerRef.current = landmarker;
      }

      if (detector || landmarker) {
        runningRef.current = true;
        lastInferenceRef.current = 0;
        lastBrightnessRef.current = 0;
        lastVideoTimeRef.current = -1;
        lightingRef.current = "unknown";

        if (requireLiveness && !landmarker) {
          // Fail closed: liveness is required but its model did not load, so
          // capture must stay disabled.
          setLivenessError(t("cam.livenessModelMissing"));
          setMessage(t("cam.positionGuide"));
        } else if (!detector) {
          // No framing guide, but the landmark tracker can still run.
          setFaceReady(true);
          setMessage(
            requireLiveness
              ? t("cam.guideUnavailableLiveness")
              : t("cam.guideUnavailable"),
          );
        } else {
          setMessage(t("cam.positionGuide"));
        }

        // Auto-start the liveness check so attendance can auto check-in / check-out
        // once the employee completes the challenges. The detector loop feeds
        // frames to the liveness controller via landmarkerRef.current.
        if (requireLiveness) {
          startLivenessCheck();
        }

        animationRef.current = requestAnimationFrame(detectFace);
      } else {
        // Fallback mode: no live guide, but capture stays available. The actual
        // face check happens on-device (face-api) when the frame is captured.
        runningRef.current = false;
        setFaceReady(true);
        setMessage(t("cam.guideUnavailableFallback"));
        if (requireLiveness) {
          setLivenessError(t("cam.livenessCannotVerify"));
        }
      }
    } catch (error) {
      console.error("[face-camera] start failed:", error);
      releaseResources();
      if (!mountedRef.current) return;
      setPhase("error");
      const message = describeCameraError(error, t);
      setErrorMessage(message);
      onErrorRef.current?.(message);
    } finally {
      startingRef.current = false;
    }
  }, [detectFace, releaseResources, requireLiveness, resetLiveness, startLivenessCheck, t]);

  // ── Capture ───────────────────────────────────────────────────────────────
  const captureFace = useCallback((force = false) => {
    // Defence in depth: the capture button is already disabled until liveness
    // passes, but never generate a descriptor without a completed check.
    if (requireLiveness && !livenessPassedRef.current) {
      setErrorMessage(t("cam.completeLivenessFirst"));
      return;
    }

    const video = videoRef.current;
    // When liveness has passed, a live face is confirmed by the landmarker —
    // the framing guide (faceReady) is not required for capture.
    if (!video || (!faceReady && !force && !livenessPassedRef.current) || capturing) return;

    if (!video.videoWidth || !video.videoHeight) {
      setErrorMessage(t("cam.frameNotReady"));
      return;
    }

    setCapturing(true);

    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;

      const context = canvas.getContext("2d");
      if (!context) throw new Error(t("cam.captureFrameError"));

      // Store the original, unmirrored frame — mirroring is a preview-only effect.
      context.drawImage(video, 0, 0, canvas.width, canvas.height);

      canvas.toBlob(
        (blob) => {
          setCapturing(false);
          if (!blob) {
            setErrorMessage(t("cam.captureFailed"));
            onErrorRef.current?.(t("cam.captureFailed"));
            return;
          }

          const url = URL.createObjectURL(blob);
          if (capturedUrlRef.current) {
            URL.revokeObjectURL(capturedUrlRef.current);
          }
          capturedUrlRef.current = url;

          setCapturedUrl(url);
          setCapturedSize(blob.size);
          setMessage(t("cam.captured"));

          // Freeze the preview so the employee can review the sample.
          runningRef.current = false;
          if (animationRef.current !== null) {
            cancelAnimationFrame(animationRef.current);
            animationRef.current = null;
          }
          streamRef.current?.getTracks().forEach((track) => track.stop());
          streamRef.current = null;

          onCapture?.(blob);
        },
        "image/jpeg",
        CAPTURE_QUALITY,
      );
    } catch (error) {
      setCapturing(false);
      const message =
        error instanceof Error ? error.message : t("cam.captureError");
      setErrorMessage(message);
      onErrorRef.current?.(message);
    }
  }, [capturing, faceReady, onCapture, requireLiveness, t]);

  captureFaceRef.current = captureFace;
  // Keep the ref in sync so the detection loop reads the latest framing state.
  faceReadyRef.current = faceReady;

  const retake = useCallback(() => {
    if (capturedUrlRef.current) {
      URL.revokeObjectURL(capturedUrlRef.current);
      capturedUrlRef.current = null;
    }
    setCapturedUrl(null);
    setCapturedSize(null);
    setErrorMessage(null);
    setFaceReady(false);
    setChecks(EMPTY_CHECKS);
    setPhase("idle");
    setMessage(t("cam.tryAgainPrompt"));
    resetLiveness();
    onRetake?.();
  }, [onRetake, resetLiveness, t]);

  // ── Lifecycle ─────────────────────────────────────────────────────────────
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseResources();
      if (autoCaptureTimerRef.current !== null) {
        window.clearTimeout(autoCaptureTimerRef.current);
        autoCaptureTimerRef.current = null;
      }
      if (capturedUrlRef.current) {
        URL.revokeObjectURL(capturedUrlRef.current);
        capturedUrlRef.current = null;
      }
    };
  }, [releaseResources]);

  // Multi-sample enrolment remounts this component for each sample. Start the
  // camera automatically so the employee only has to capture, not restart.
  useEffect(() => {
    if (!autoStart) return;
    void startCamera();
  }, [autoStart, startCamera]);

  // Pause detection when the tab is hidden to save battery.
  useEffect(() => {
    function onVisibilityChange() {
      if (document.hidden) {
        if (animationRef.current !== null) {
          cancelAnimationFrame(animationRef.current);
          animationRef.current = null;
        }
      } else if (runningRef.current && animationRef.current === null) {
        lastInferenceRef.current = 0;
        animationRef.current = requestAnimationFrame(detectFace);
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [detectFace]);

  // Arm auto-capture once when liveness passes (attendance check-in / check-out flow).
  useEffect(() => {
    if (autoCaptureOnLiveness && livenessPassed && !capturedUrl) {
      autoCapturePendingRef.current = true;
    }
  }, [autoCaptureOnLiveness, livenessPassed, capturedUrl]);

  // Arm auto-capture as soon as the face is framed correctly (hands-free flow).
  // Skipped when liveness is required — that path uses `autoCaptureOnLiveness`.
  useEffect(() => {
    if (!autoCapture || requireLiveness) return;
    if (faceReady && !capturedUrl) {
      autoCapturePendingRef.current = true;
    }
  }, [autoCapture, requireLiveness, faceReady, capturedUrl]);

  // Execute the armed auto-capture once conditions are met. Runs at most once per
  // liveness session because `autoCapturePendingRef` is consumed on attempt.
  //
  // The delay timer is stored in a ref (not a local variable) so the re-render
  // caused by `setAutoCapturing(true)` does NOT run a cleanup that cancels it —
  // that was the bug preventing hands-free auto-capture from ever firing.
  useEffect(() => {
    if (!autoCapturePendingRef.current) return;
    // When liveness has passed, a live face is confirmed by the landmarker.
    // The framing guide (faceReady) may not agree if the detector is
    // unavailable or stricter, so bypass it for auto-capture.
    if (!livenessPassed && (!faceReady || capturing || capturedUrl)) return;
    if (capturing || capturedUrl) return;
    autoCapturePendingRef.current = false;
    setAutoCapturing(true);
    autoCaptureTimerRef.current = window.setTimeout(() => {
      autoCaptureTimerRef.current = null;
      setAutoCapturing(false);
      void captureFaceRef.current?.(true);
    }, 600);
  }, [faceReady, capturing, capturedUrl, livenessPassed]);

  // ── Derived view state ────────────────────────────────────────────────────
  const ovalBorder = faceReady ? "#22c55e" : "rgba(255, 255, 255, 0.9)";
  const ovalGlow = faceReady
    ? "0 0 0 4px rgba(34, 197, 94, 0.18), 0 0 32px rgba(34, 197, 94, 0.45)"
    : "0 0 0 4px rgba(0, 0, 0, 0.18)";

  const statusText = (() => {
    if (phase === "error") return t("cam.statusError");
    if (phase === "starting") return t("cam.statusStarting");
    if (capturedUrl) return t("cam.statusCaptured");
    if (phase !== "active") return t("cam.statusOff");
    if (faceReady) return t("cam.statusReady");
    if (checks.faceFound) return t("cam.statusAdjust");
    return t("cam.statusNoFace");
  })();

  const statusColor = (() => {
    if (phase === "error") return "#dc2626";
    if (capturedUrl || faceReady) return "#16a34a";
    if (phase === "active" && checks.faceFound) return "#d97706";
    return "#64748b";
  })();

  const checklist: { key: keyof FramingChecks; label: string }[] = [
    { key: "faceFound", label: t("cam.checkFace") },
    { key: "centered", label: t("cam.checkPosition") },
    { key: "sized", label: t("cam.checkDistance") },
    { key: "lighting", label: t("cam.checkLighting") },
  ];

  return (
    <div style={styles.wrapper}>
      <div style={styles.previewHeader}>
        <span style={styles.previewTitle}>{resolvedTitle}</span>
        <span style={{ ...styles.statusPill, color: statusColor }}>
          <span
            style={{
              ...styles.statusDot,
              background: statusColor,
              boxShadow: `0 0 0 3px ${statusColor}22`,
            }}
          />
          {statusText}
        </span>
      </div>

      <div style={styles.previewFrame}>
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          aria-label="Live camera preview"
          style={{
            ...styles.video,
            opacity: cameraActive && !capturedUrl ? 1 : 0,
          }}
        />

        {/* Canvas overlay for face landmarks drawing */}
        {cameraActive && !capturedUrl && (
          <canvas
            ref={canvasRef}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: "scaleX(-1)",
              pointerEvents: "none",
            }}
          />
        )}

        {capturedUrl && (
          hideCapturedPreview ? (
            // Do not show the employee's face back to them — neutral placeholder.
            <div style={styles.capturedHidden}>
              <span style={styles.capturedHiddenIcon}>✓</span>
              <span>{t("cam.captured")}</span>
            </div>
          ) : (
            // Captured still replaces the live preview so it can be reviewed.
            <img
              src={capturedUrl}
              alt="Captured face sample preview"
              style={styles.capturedImage}
            />
          )
        )}

        {!cameraActive && !capturedUrl && (
          <>
            <div style={styles.placeholder}>
              <span style={styles.placeholderIcon}>◎</span>
              <span style={styles.placeholderText}>
                {phase === "error" ? t("cam.unavailable") : t("cam.previewOff")}
              </span>
            </div>

            {/* Start camera button overlaid on the preview (FaceLogin style) */}
            <button
              type="button"
              onClick={startCamera}
              disabled={phase === "starting"}
              className="face-camera-btn face-camera-btn--primary face-camera-btn--start"
              style={{
                ...styles.startOverlayButton,
                ...(phase === "starting" ? styles.startOverlayButtonDisabled : {}),
              }}
            >
              {phase === "starting"
                ? t("cam.startingCamera")
                : phase === "error"
                  ? t("cam.tryCameraAgain")
                  : t("cam.startCamera")}
            </button>
          </>
        )}

        {phase === "starting" && (
          <div style={styles.loadingOverlay}>
            <span style={styles.spinner} />
            <span style={styles.loadingText}>{t("cam.startingCamera")}</span>
          </div>
        )}

        {cameraActive && !capturedUrl && (
          <div style={styles.overlay}>
            {/* Face detection active badge */}
            <div style={styles.detectionBadge}>
              {t("cam.detectionActive")}
            </div>
            <div
              style={{
                ...styles.oval,
                borderColor: ovalBorder,
                boxShadow: ovalGlow,
                transition: "border-color 160ms ease, box-shadow 160ms ease",
              }}
            />
            <div style={styles.cornerTopLeft} />
            <div style={styles.cornerTopRight} />
            <div style={styles.cornerBottomLeft} />
            <div style={styles.cornerBottomRight} />
            <div style={styles.previewMessage}>{message}</div>

            {/* Capture / Stop buttons overlaid on the preview (FaceLogin style) */}
            <div style={styles.cameraActionButtons}>
              <button
                type="button"
                onClick={() => captureFace()}
                disabled={
                  capturing ||
                  autoCapturing ||
                  (detectionAvailable && !faceReady && !livenessPassed) ||
                  (requireLiveness && !livenessPassed)
                }
                className="face-camera-btn face-camera-btn--primary face-camera-btn--capture"
                style={{
                  ...styles.cameraActionButton,
                  ...(capturing ||
                  autoCapturing ||
                  (detectionAvailable && !faceReady && !livenessPassed) ||
                  (requireLiveness && !livenessPassed)
                    ? styles.cameraActionButtonDisabled
                    : {}),
                }}
              >
                {capturing
                  ? t("cam.capturing")
                  : autoCapturing
                    ? t("cam.capturingAuto")
                    : t("cam.captureFace")}
              </button>
              <button
                type="button"
                onClick={stopCamera}
                className="face-camera-btn face-camera-btn--secondary"
                style={styles.cameraActionButton}
              >
                {t("cam.stop")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Live framing checklist */}
      <div style={styles.checkRow}>
        {checklist.map((item) => {
          const passed = checks[item.key];
          return (
            <span
              key={item.key}
              style={{
                ...styles.checkItem,
                borderColor: passed ? "#a7f3d0" : "var(--line)",
                background: passed ? "#ecfdf5" : "var(--surface-2)",
                color: passed ? "#047857" : "var(--muted)",
              }}
            >
              <span
                style={{
                  ...styles.checkDot,
                  background: passed ? "#10b981" : "#cbd5e1",
                }}
              />
              {item.label}
            </span>
          );
        })}
      </div>

      {/* Active-liveness challenges (only when required and the camera is live) */}
      {requireLiveness && cameraActive && (
        <div style={styles.livenessWrap}>
          {autoCaptureOnLiveness ? (
            <LivenessChallengePanel
              challenges={challenges}
              currentIndex={challengeIndex}
              passed={livenessPassed}
              onStart={startLivenessCheck}
              onRetry={startLivenessCheck}
              onCapture={() => captureFace()}
            />
          ) : (
            <LivenessChallengePanel
              challenges={challenges}
              currentIndex={challengeIndex}
              passed={livenessPassed}
              onStart={startLivenessCheck}
              onRetry={startLivenessCheck}
            />
          )}
          {livenessError ? (
            <p role="alert" style={styles.livenessError}>
              {livenessError}
            </p>
          ) : null}
        </div>
      )}

      {/* Status message / error */}
      {errorMessage ? (
        <div role="alert" style={styles.errorBox}>
          <strong style={styles.errorTitle}>{t("cam.problem")}</strong>
          <span>{errorMessage}</span>
        </div>
      ) : (
        <p style={styles.messageText} aria-live="polite">
          {autoCapturing
            ? t("cam.autoCapturing")
            : message}
        </p>
      )}

      {/* Actions */}
      <div style={styles.actions} className="face-camera-actions">
        {capturedUrl ? (
          <>
            <button
              type="button"
              onClick={retake}
              style={styles.primaryButton}
              className="face-camera-btn face-camera-btn--primary"
            >
              {t("cam.retake")}
            </button>
            <span style={styles.capturedMeta}>
              {t("cam.sampleReady")}
              {capturedSize
                ? ` · ${Math.max(1, Math.round(capturedSize / 1024))} KB`
                : ""}
            </span>
          </>
        ) : phase === "active" ? (
          // Capture / Stop buttons are rendered as an overlay on the preview instead
          null
        ) : (
          // Start button is rendered as an overlay on the preview instead
          null
        )}
      </div>

      <p style={styles.hint}>
        {t("cam.hint")}
      </p>
    </div>
  );
}

// ── Styles ──────────────────────────────────────────────────────────────────

const styles: Record<string, CSSProperties> = {
  wrapper: {
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
    width: "100%",
    maxWidth: 480,
    margin: "0 auto",
  },
  previewHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
    marginBottom: "0.25rem",
  },
  previewTitle: {
    fontSize: "0.95rem",
    fontWeight: 700,
    color: "var(--ink)",
    letterSpacing: "-0.01em",
  },
  statusPill: {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.4rem",
    padding: "0.3rem 0.75rem",
    borderRadius: 999,
    background: "var(--surface-2)",
    border: "1.5px solid var(--line)",
    fontSize: "0.75rem",
    fontWeight: 700,
    whiteSpace: "nowrap",
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: "50%",
    flexShrink: 0,
  },
  previewFrame: {
    position: "relative",
    width: "100%",
    aspectRatio: "3 / 4",
    borderRadius: 20,
    overflow: "hidden",
    background: "#0b1412",
    boxShadow: "0 20px 48px rgba(6, 37, 27, 0.25)",
  },
  video: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    transform: "scaleX(-1)", // mirror the preview only
    transition: "opacity 200ms ease",
  },
  capturedImage: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    // Mirror the captured still so it matches the mirrored live preview.
    // The underlying blob stays unmirrored, so face descriptors remain
    // consistent with enrolment.
    transform: "scaleX(-1)",
  },
  capturedHidden: {
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.6rem",
    color: "#ffffff",
    background:
      "radial-gradient(circle at 50% 40%, rgba(8, 100, 68, 0.55), #0b1412 70%)",
    fontSize: "0.95rem",
    fontWeight: 700,
  },
  capturedHiddenIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 64,
    height: 64,
    borderRadius: "50%",
    background: "rgba(34, 197, 94, 0.2)",
    color: "#4ade80",
    fontSize: "2rem",
    lineHeight: 1,
  },
  placeholder: {
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.6rem",
    color: "rgba(255, 255, 255, 0.72)",
    background:
      "radial-gradient(circle at 50% 40%, rgba(8, 100, 68, 0.35), #0b1412 70%)",
  },
  placeholderIcon: {
    fontSize: "3rem",
    lineHeight: 1,
    color: "rgba(255, 255, 255, 0.5)",
  },
  placeholderText: {
    fontSize: "0.9rem",
    fontWeight: 600,
  },
  loadingOverlay: {
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.8rem",
    background: "rgba(6, 23, 18, 0.75)",
    color: "#ffffff",
  },
  spinner: {
    width: 38,
    height: 38,
    borderRadius: "50%",
    border: "3px solid rgba(255, 255, 255, 0.25)",
    borderTopColor: "#ffffff",
    animation: "faceCameraSpin 0.9s linear infinite",
  },
  loadingText: {
    fontSize: "0.9rem",
    fontWeight: 600,
  },
  overlay: {
    position: "absolute",
    inset: 0,
    pointerEvents: "none",
  },
  detectionBadge: {
    position: "absolute",
    left: 16,
    top: 16,
    borderRadius: 999,
    background: "rgba(0, 0, 0, 0.55)",
    border: "1px solid rgba(255, 255, 255, 0.15)",
    padding: "0.55rem 1rem",
    fontSize: "0.75rem",
    fontWeight: 700,
    color: "#ffffff",
    whiteSpace: "nowrap",
    backdropFilter: "blur(6px)",
  },
  oval: {
    position: "absolute",
    top: "50%",
    left: "50%",
    width: "62%",
    height: "78%",
    transform: "translate(-50%, -50%)",
    borderRadius: "50%",
    // Use longhand border properties so the render-time `borderColor` override
    // does not conflict with a shorthand `border` (React warns about mixing).
    borderWidth: 3,
    borderStyle: "solid",
    borderColor: "rgba(255, 255, 255, 0.9)",
  },
  cornerTopLeft: {
    position: "absolute",
    top: "10%",
    left: "10%",
    width: 30,
    height: 30,
    borderTop: "3px solid rgba(255, 255, 255, 0.9)",
    borderLeft: "3px solid rgba(255, 255, 255, 0.9)",
    borderTopLeftRadius: 12,
  },
  cornerTopRight: {
    position: "absolute",
    top: "10%",
    right: "10%",
    width: 30,
    height: 30,
    borderTop: "3px solid rgba(255, 255, 255, 0.9)",
    borderRight: "3px solid rgba(255, 255, 255, 0.9)",
    borderTopRightRadius: 12,
  },
  cornerBottomLeft: {
    position: "absolute",
    bottom: "16%",
    left: "10%",
    width: 30,
    height: 30,
    borderBottom: "3px solid rgba(255, 255, 255, 0.9)",
    borderLeft: "3px solid rgba(255, 255, 255, 0.9)",
    borderBottomLeftRadius: 12,
  },
  cornerBottomRight: {
    position: "absolute",
    bottom: "16%",
    right: "10%",
    width: 30,
    height: 30,
    borderBottom: "3px solid rgba(255, 255, 255, 0.9)",
    borderRight: "3px solid rgba(255, 255, 255, 0.9)",
    borderBottomRightRadius: 12,
  },
  previewMessage: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "1.2rem",
    padding: "0 1.5rem",
    textAlign: "center",
    color: "#ffffff",
    fontSize: "0.9rem",
    fontWeight: 700,
    textShadow: "0 1px 8px rgba(0, 0, 0, 0.65)",
  },
  checkRow: {
    display: "grid",
    gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
    gap: "0.5rem",
  },
  checkItem: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.35rem",
    padding: "0.45rem 0.35rem",
    borderRadius: 10,
    // Longhand border properties so the render-time `borderColor` override does
    // not conflict with a shorthand `border` (React warns about mixing).
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "var(--line)",
    fontSize: "0.75rem",
    fontWeight: 700,
    whiteSpace: "nowrap",
  },
  checkDot: {
    width: 7,
    height: 7,
    borderRadius: "50%",
    flexShrink: 0,
  },
  messageText: {
    margin: 0,
    textAlign: "center",
    fontSize: "0.88rem",
    fontWeight: 600,
    color: "var(--muted)",
    lineHeight: 1.5,
  },
  errorBox: {
    display: "flex",
    flexDirection: "column",
    gap: "0.25rem",
    padding: "0.9rem 1rem",
    borderRadius: 12,
    background: "#fef2f2",
    border: "1px solid #fecaca",
    color: "#991b1b",
    fontSize: "0.86rem",
    lineHeight: 1.5,
  },
  errorTitle: {
    fontSize: "0.8rem",
    fontWeight: 800,
    textTransform: "uppercase",
    letterSpacing: "0.05em",
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: "0.75rem",
    flexWrap: "wrap",
  },
  primaryButton: {
    flex: 1,
    minWidth: "12rem",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "0.9rem 1.2rem",
    borderRadius: 14,
    border: "none",
    background: "linear-gradient(135deg, #086444, #0a8a5a)",
    color: "#ffffff",
    fontSize: "0.95rem",
    fontWeight: 700,
    cursor: "pointer",
    boxShadow: "0 6px 16px rgba(8, 100, 68, 0.28)",
    transition: "all 150ms ease",
  },
  primaryButtonDisabled: {
    background: "#c4dbd0",
    color: "#f8fafc",
    cursor: "not-allowed",
    boxShadow: "none",
  },
  startOverlayButton: {
    position: "absolute",
    left: "50%",
    bottom: "1.25rem",
    transform: "translateX(-50%)",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.4rem",
    padding: "0.55rem 0.85rem",
    borderRadius: 10,
    border: "none",
    background: "linear-gradient(135deg, #086444, #0a8a5a)",
    color: "#ffffff",
    fontSize: "0.8rem",
    fontWeight: 700,
    cursor: "pointer",
    boxShadow: "0 4px 12px rgba(8, 100, 68, 0.3)",
    transition: "all 150ms ease",
    zIndex: 10,
    whiteSpace: "nowrap",
  },
  startOverlayButtonDisabled: {
    background: "#c4dbd0",
    color: "#f8fafc",
    cursor: "not-allowed",
    boxShadow: "none",
  },
  cameraActionButtons: {
    position: "absolute",
    left: "50%",
    bottom: "1rem",
    transform: "translateX(-50%)",
    display: "flex",
    gap: "0.5rem",
    zIndex: 10,
    pointerEvents: "auto",
  },
  cameraActionButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.4rem",
    padding: "0.55rem 0.85rem",
    borderRadius: 10,
    border: "none",
    background: "linear-gradient(135deg, #086444, #0a8a5a)",
    color: "#ffffff",
    fontSize: "0.8rem",
    fontWeight: 700,
    cursor: "pointer",
    boxShadow: "0 4px 12px rgba(8, 100, 68, 0.3)",
    transition: "all 150ms ease",
    whiteSpace: "nowrap",
  },
  cameraActionButtonDisabled: {
    background: "#c4dbd0",
    color: "#f8fafc",
    cursor: "not-allowed",
    boxShadow: "none",
  },
  secondaryButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "0.9rem 1.2rem",
    borderRadius: 14,
    border: "1.5px solid var(--line)",
    background: "var(--surface)",
    color: "var(--ink)",
    fontSize: "0.9rem",
    fontWeight: 700,
    cursor: "pointer",
    transition: "all 150ms ease",
  },
  capturedMeta: {
    fontSize: "0.82rem",
    fontWeight: 600,
    color: "var(--muted)",
  },
  hint: {
    margin: 0,
    fontSize: "0.8rem",
    lineHeight: 1.55,
    color: "var(--muted)",
    textAlign: "center",
  },
  livenessWrap: {
    display: "flex",
    flexDirection: "column",
    gap: "0.6rem",
  },
  livenessError: {
    margin: 0,
    padding: "0.7rem 0.85rem",
    borderRadius: 10,
    background: "#fef2f2",
    border: "1px solid #fecaca",
    color: "#991b1b",
    fontSize: "0.82rem",
    fontWeight: 600,
    lineHeight: 1.45,
  },
};