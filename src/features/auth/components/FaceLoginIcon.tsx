"use client";

import { ScanFace, CheckCircle2, AlertCircle, Camera, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import type { FaceLandmarker } from "@mediapipe/tasks-vision";

import {
  getCameraErrorMessage,
  getCameraStream,
  stopCameraStream,
} from "@/lib/face/camera";

import { createFaceLandmarker } from "@/lib/face/landmarker";
import { analyzeFace } from "@/lib/face/face-analysis";
import { drawFaceLandmarks } from "@/lib/face/draw-landmarks";
import {
  detectFaceDescriptor,
  loadFaceRecognitionModels,
} from "@/lib/face/face-recognition.client";
import { writeStoredSession } from "@/app/lib/session";
import type { SessionUser } from "@/shared/types";

import type { FaceDetectionStatus } from "@/types/face";

const statusMessages: Record<FaceDetectionStatus, string> = {
  loading: "Scanning your face…",
  "no-face": "No face detected. Please look at the camera.",
  "multiple-faces": "Multiple faces detected. Only one person is allowed.",
  "face-too-small": "Move closer to the camera.",
  "off-center": "Please center your face.",
  "poor-lighting": "Adjust the lighting around your face.",
  ready: "Face detected. Recognizing…",
};

type Props = {
  /** Called with the dashboard path the app should navigate to after login. */
  onSuccess: (redirectTo: string) => void;
  /** Lets the login screen switch back to the password form. */
  onCancel: () => void;
};

/**
 * Icon-only face-scan login (iOS Face ID style).
 *
 * No camera preview is shown by default. A tiny (1×1px) hidden video element
 * captures frames automatically when the modal opens, and the face descriptor
 * is sent to the server for identification.
 *
 * A small preview button lets the user see their face before scanning.
 *
 * Flow:
 *   1. Mount → start camera (tiny hidden video) + load models IN PARALLEL
 *   2. As soon as both are ready → auto-capture descriptor → identify
 *   3. On match → show "Login Only" / "Login + Attendance" options
 *   4. On failure → show "Face Not Recognized" with "Try Face ID Again"
 */
export default function FaceLoginIcon({ onSuccess, onCancel }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const frameRef = useRef<number | null>(null);
  const identifyTimerRef = useRef<number | null>(null);
  const cameraRetryTimerRef = useRef<number | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [status, setStatus] = useState<FaceDetectionStatus>("loading");
  const [error, setError] = useState("");
  const [isIdentifying, setIsIdentifying] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const [pendingToken, setPendingToken] = useState("");
  const [employee, setEmployee] = useState<{
    fullName: string;
    email: string;
  } | null>(null);

  const [completingAction, setCompletingAction] = useState<
    "LOGIN_ONLY" | "LOGIN_WITH_ATTENDANCE" | null
  >(null);
  const [completeError, setCompleteError] = useState("");

  // Track whether we've already attempted auto-identify for this session
  const autoIdentifyAttemptedRef = useRef(false);
  // Track whether models are loaded
  const modelsLoadedRef = useRef(false);
  // Track whether camera is ready
  const cameraReadyRef = useRef(false);
  // Track camera retry attempts
  const cameraRetryRef = useRef(0);

  // Release camera, model and animation frame on unmount.
  useEffect(() => {
    return () => {
      stopCameraStream(streamRef.current);
      landmarkerRef.current?.close();
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
      if (identifyTimerRef.current !== null) {
        clearTimeout(identifyTimerRef.current);
        identifyTimerRef.current = null;
      }
      if (cameraRetryTimerRef.current !== null) {
        clearTimeout(cameraRetryTimerRef.current);
        cameraRetryTimerRef.current = null;
      }
    };
  }, []);

  // Hidden detection loop — runs only while the camera is active.
  // Video is 1×1px and visibility:hidden so it's invisible but still renders
  // frames for face-api.js to read.
  useEffect(() => {
    if (!videoRef.current) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const landmarker = landmarkerRef.current;

    if (!video || !canvas || !landmarker) return;

    let lastVideoTime = -1;
    let lastDetectionTime = 0;

    function detectFrame() {
      if (
        !video ||
        !canvas ||
        !landmarker ||
        video.readyState < 2 ||
        video.videoWidth === 0 ||
        video.videoHeight === 0
      ) {
        frameRef.current = requestAnimationFrame(detectFrame);
        return;
      }

      const now = performance.now();

      if (
        video.currentTime !== lastVideoTime &&
        now - lastDetectionTime >= 33
      ) {
        lastVideoTime = video.currentTime;
        lastDetectionTime = now;

        try {
          const result = landmarker.detectForVideo(video, now);

          const faces = result.faceLandmarks;

          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;

          if (faces.length === 1) {
            const analysis = analyzeFace(faces, video);

            setStatus((current) =>
              current === analysis.status ? current : analysis.status
            );

            drawFaceLandmarks(canvas, faces[0], analysis.status === "ready");
          } else {
            const nextStatus: FaceDetectionStatus =
              faces.length > 1 ? "multiple-faces" : "no-face";

            setStatus((current) =>
              current === nextStatus ? current : nextStatus
            );

            drawFaceLandmarks(canvas, undefined, false);
          }
        } catch (detectionError) {
          console.error("Face detection error:", detectionError);
        }
      }

      frameRef.current = requestAnimationFrame(detectFrame);
    }

    frameRef.current = requestAnimationFrame(detectFrame);

    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, []);

  async function startCamera() {
    setIsLoading(true);
    setError("");
    autoIdentifyAttemptedRef.current = false;
    modelsLoadedRef.current = false;
    cameraReadyRef.current = false;
    cameraRetryRef.current = 0;

    stopCameraStream(streamRef.current);
    streamRef.current = null;

    landmarkerRef.current?.close();
    landmarkerRef.current = null;

    const MAX_CAMERA_RETRIES = 2;
    const CAMERA_RETRY_DELAY_MS = 500;

    const attemptCamera = async (retryCount: number): Promise<void> => {
      try {
        if (!window.isSecureContext) {
          throw new Error("HTTPS_REQUIRED");
        }

        // Front-facing camera only — faster login, no back-camera switch.
        const stream = await getCameraStream("user");

        streamRef.current = stream;

        if (!videoRef.current) {
          stopCameraStream(stream);
          streamRef.current = null;
          return;
        }

        videoRef.current.srcObject = stream;
        await videoRef.current.play();

        // Also feed the preview video if it's mounted
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
          await previewVideoRef.current.play();
        }

        cameraReadyRef.current = true;

        // Load landmarker and recognition models IN PARALLEL for faster startup.
        const [landmarker] = await Promise.all([
          createFaceLandmarker(),
          loadFaceRecognitionModels((label) => {
            setStatus("loading" as FaceDetectionStatus);
          }),
        ]);

        landmarkerRef.current = landmarker;
        modelsLoadedRef.current = true;
        setStatus("no-face");

        // Auto-identify immediately — no artificial delay.
        if (!autoIdentifyAttemptedRef.current) {
          autoIdentifyAttemptedRef.current = true;
          await identifyFace();
        }

        // If first attempt failed, retry quickly (up to 2 total attempts)
        let idAttempts = 1;
        const maxIdAttempts = 2;

        const idAttemptLoop = async () => {
          if (autoIdentifyAttemptedRef.current && idAttempts > 1) return;
          if (employee && pendingToken) return; // already succeeded

          idAttempts++;
          await identifyFace();

          if (!employee && !error && idAttempts < maxIdAttempts) {
            identifyTimerRef.current = window.setTimeout(idAttemptLoop, 800);
          }
        };

        if (!employee && !error) {
          identifyTimerRef.current = window.setTimeout(idAttemptLoop, 800);
        }
      } catch (err) {
        stopCameraStream(streamRef.current);
        streamRef.current = null;

        landmarkerRef.current?.close();
        landmarkerRef.current = null;

        const errorMessage = err instanceof Error ? err.message : "";

        if (errorMessage === "HTTPS_REQUIRED") {
          setError("Use HTTPS or localhost to access the camera.");
          setIsLoading(false);
          return;
        }

        const cameraError = getCameraErrorMessage(err);

        // Retry camera start on transient errors (camera in use, etc.)
        if (
          retryCount < MAX_CAMERA_RETRIES &&
          (cameraError.includes("another application") ||
            cameraError.includes("used by another") ||
            cameraError.includes("NotReadable") ||
            cameraError.includes("Abort"))
        ) {
          cameraRetryRef.current = retryCount + 1;
          setError(
            `Camera busy (attempt ${retryCount + 1}/${MAX_CAMERA_RETRIES}). Retrying…`
          );
          cameraRetryTimerRef.current = window.setTimeout(() => {
            void attemptCamera(retryCount + 1);
          }, CAMERA_RETRY_DELAY_MS);
          return;
        }

        setError(cameraError);
        setIsLoading(false);
      }
    };

    void attemptCamera(0);
  }

  function stopCamera() {
    stopCameraStream(streamRef.current);
    streamRef.current = null;

    landmarkerRef.current?.close();
    landmarkerRef.current = null;

    if (identifyTimerRef.current !== null) {
      clearTimeout(identifyTimerRef.current);
      identifyTimerRef.current = null;
    }
    if (cameraRetryTimerRef.current !== null) {
      clearTimeout(cameraRetryTimerRef.current);
      cameraRetryTimerRef.current = null;
    }

    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }

    if (canvasRef.current) {
      const context = canvasRef.current.getContext("2d");
      context?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
  }

  /**
   * Generates a descriptor from the hidden camera frame and asks the
   * server to identify the employee. On success, stores the pending token
   * and shows the two login options.
   */
  async function identifyFace() {
    if (isIdentifying) return;

    const video = videoRef.current;

    if (!video) {
      setError("Camera is not ready");
      return;
    }

    setIsIdentifying(true);

    try {
      const detectionResult = await detectFaceDescriptor(video);

      if (!detectionResult.ok) {
        throw new Error((detectionResult as { message: string }).message);
      }

      const descriptor = detectionResult.face.descriptor;

      const response = await fetch("/api/v1/auth/face/identify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ descriptor }),
      });

      const result = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: {
          pendingToken: string;
          employee: { fullName: string; email: string };
        };
      } | null;

      if (!response.ok || !result?.success || !result.data) {
        throw new Error(result?.message || "Face not recognized");
      }

      setPendingToken(result.data.pendingToken);
      setEmployee(result.data.employee);

      // Recognition succeeded; the camera is no longer needed.
      stopCamera();
    } catch (err) {
      // Don't set error on first attempt — let the retry loop handle it.
      if (!autoIdentifyAttemptedRef.current) {
        setError(err instanceof Error ? err.message : "Face recognition failed");
      }
    } finally {
      setIsIdentifying(false);
    }
  }

  /**
   * Completes login with the chosen action. The server creates the session and,
   * for LOGIN_WITH_ATTENDANCE, records the appropriate attendance event.
   */
  async function completeLogin(action: "LOGIN_ONLY" | "LOGIN_WITH_ATTENDANCE") {
    if (completingAction || !pendingToken) return;

    setCompletingAction(action);
    setCompleteError("");

    try {
      const response = await fetch("/api/v1/auth/face/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pendingToken, action }),
      });

      const result = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: {
          user: { id: string; fullName: string; email: string; role: string };
        };
      } | null;

      if (!response.ok || !result?.success || !result.data) {
        throw new Error(result?.message || "Unable to complete login");
      }

      // Persist session client-side so readStoredSession() finds it on reload.
      const displayName = result.data.user.fullName || result.data.user.id;
      const sessionUser: SessionUser = {
        id: result.data.user.id,
        staffId: result.data.user.id,
        username: displayName,
        email: result.data.user.email,
        phone: undefined,
        role: result.data.user.role as SessionUser["role"],
        name: displayName,
        photoUrl: undefined,
      };
      writeStoredSession(sessionUser);

      const redirectTo = "/dashboard";

      onSuccess(redirectTo);
    } catch (err) {
      setCompleteError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setCompletingAction(null);
    }
  }

  function resetAll() {
    stopCamera();
    setPendingToken("");
    setEmployee(null);
    setCompleteError("");
    setError("");
    setStatus("loading");
    setIsLoading(true);
    autoIdentifyAttemptedRef.current = false;
    modelsLoadedRef.current = false;
    cameraReadyRef.current = false;
    cameraRetryRef.current = 0;
    setShowPreview(false);
    void startCamera();
  }

  // ── Auto-start on mount ────────────────────────────────────────────────
  useEffect(() => {
    void startCamera();
  }, []);

  // ── Styles ─────────────────────────────────────────────────────────────

  const card = {
    borderRadius: "16px",
    border: "1px solid var(--line)",
    background: "var(--surface)",
    boxShadow: "0 1px 3px rgba(0,0,0,0.06), 0 4px 12px rgba(0,0,0,0.04)",
  } as React.CSSProperties;

  const sectionTitle = {
    margin: 0,
    fontSize: "0.68rem",
    fontWeight: 700,
    letterSpacing: "0.1em",
    textTransform: "uppercase",
    color: "var(--muted)",
  } as React.CSSProperties;

  const statusText = {
    margin: 0,
    fontSize: "0.95rem",
    fontWeight: 600,
    color: "var(--ink)",
  } as React.CSSProperties;

  const primaryButton = (disabled: boolean) =>
    ({
      width: "100%",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: "0.5rem",
      padding: "0.95rem 1rem",
      borderRadius: "12px",
      border: "none",
      background: disabled
        ? "#c4dbd0"
        : "linear-gradient(135deg, #086444, #0a8a5a)",
      color: "#ffffff",
      fontSize: "0.95rem",
      fontWeight: 700,
      cursor: disabled ? "not-allowed" : "pointer",
      opacity: disabled ? 0.6 : 1,
      transition: "all 150ms ease",
      boxShadow: disabled ? "none" : "0 4px 12px rgba(8, 100, 68, 0.3)",
    } as React.CSSProperties);

  const outlineButton = (disabled: boolean) =>
    ({
      width: "100%",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: "0.5rem",
      padding: "0.9rem 1rem",
      borderRadius: "12px",
      border: "1.5px solid var(--line)",
      background: "var(--surface)",
      color: "var(--ink)",
      fontSize: "0.9rem",
      fontWeight: 600,
      cursor: disabled ? "not-allowed" : "pointer",
      opacity: disabled ? 0.5 : 1,
      transition: "all 150ms ease",
    } as React.CSSProperties);

  const ghostButton = (disabled: boolean) =>
    ({
      width: "100%",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "0.8rem 1rem",
      borderRadius: "12px",
      border: "1.5px solid var(--line)",
      background: "transparent",
      color: "var(--muted)",
      fontSize: "0.9rem",
      fontWeight: 600,
      cursor: disabled ? "not-allowed" : "pointer",
      opacity: disabled ? 0.4 : 1,
      transition: "all 150ms ease",
    } as React.CSSProperties);

  const errorBox = {
    borderRadius: "12px",
    border: "1px solid #fecaca",
    background: "#fef2f2",
    padding: "0.85rem 1rem",
    color: "#991b1b",
    fontSize: "0.88rem",
    fontWeight: 500,
    lineHeight: 1.5,
  } as React.CSSProperties;

  // Step 1: recognition successful — show the two options.
  if (employee && pendingToken) {
    return (
      <div className="face-login-dialog">
        <div className="face-login-success-card">
          <div className="face-login-success-icon">
            <CheckCircle2 size={44} />
          </div>
          <h2 className="face-login-success-title">Face recognized successfully</h2>
          <p className="face-login-success-sub">
            Welcome back, {employee.fullName}
          </p>
        </div>

        <div className="face-login-section">
          <p className="face-login-section-title">What would you like to do?</p>
        </div>

        <div className="face-login-options">
          <button
            type="button"
            onClick={() => void completeLogin("LOGIN_ONLY")}
            disabled={completingAction === "LOGIN_ONLY"}
            className="face-login-option"
          >
            <div className="face-login-option-copy">
              <span className="face-login-option-title">
                {completingAction === "LOGIN_ONLY" ? "Completing…" : "Login Only"}
              </span>
              <span className="face-login-option-desc">
                Log in without creating an attendance record.
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => void completeLogin("LOGIN_WITH_ATTENDANCE")}
            disabled={completingAction === "LOGIN_WITH_ATTENDANCE"}
            className="face-login-option is-active"
          >
            <div className="face-login-option-copy">
              <span className="face-login-option-title">
                {completingAction === "LOGIN_WITH_ATTENDANCE"
                  ? "Completing…"
                  : "Login + Attendance"}
              </span>
              <span className="face-login-option-desc">
                Log in and automatically record attendance based on Cambodia
                time.
              </span>
            </div>
          </button>
        </div>

        {completeError && <div className="face-login-error">{completeError}</div>}

        <button
          type="button"
          onClick={resetAll}
          disabled={completingAction !== null}
          className="face-login-scan-again"
        >
          Not you? Scan again
        </button>
      </div>
    );
  }

  // Step 2: icon-only scanning flow (no camera preview by default).
  return (
    <div className="space-y-4">
      {/* Tiny hidden video + canvas for frame capture (not visible to user) */}
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: 1,
          height: 1,
          visibility: "hidden",
        }}
      />
      <canvas
        ref={canvasRef}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: 1,
          height: 1,
          visibility: "hidden",
        }}
      />

      {/* Optional small preview so user can see their face */}
      {showPreview && (
        <div
          style={{
            position: "relative",
            width: 200,
            height: 260,
            borderRadius: 16,
            overflow: "hidden",
            background: "#0b1412",
            border: "1px solid var(--line)",
            boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
            margin: "0 auto 1rem",
          }}
        >
          <video
            ref={previewVideoRef}
            autoPlay
            muted
            playsInline
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: "scaleX(-1)",
            }}
          />
          <button
            type="button"
            onClick={() => setShowPreview(false)}
            style={{
              position: "absolute",
              top: 8,
              right: 8,
              width: 28,
              height: 28,
              borderRadius: "50%",
              border: "none",
              background: "rgba(0,0,0,0.5)",
              color: "#ffffff",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              backdropFilter: "blur(4px)",
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Icon + status area */}
      <div style={card}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "1rem",
            padding: "2rem 1rem",
            textAlign: "center",
          }}
        >
          <div
            style={{
              width: 80,
              height: 80,
              borderRadius: "50%",
              background: "rgba(8, 100, 68, 0.1)",
              border: "1px solid rgba(8, 100, 68, 0.2)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ScanFace size={40} strokeWidth={2.5} color="#086444" />
          </div>

          {/* Small preview toggle button */}
          <button
            type="button"
            onClick={() => setShowPreview(true)}
            disabled={isLoading || isIdentifying || !!error}
            style={{
              width: 36,
              height: 36,
              borderRadius: "50%",
              border: "none",
              background: isLoading || isIdentifying || !!error
                ? "#c4dbd0"
                : "rgba(8, 100, 68, 0.1)",
              color: isLoading || isIdentifying || !!error
                ? "#9ca3af"
                : "#086444",
              cursor: isLoading || isIdentifying || !!error
                ? "not-allowed"
                : "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "all 150ms ease",
            }}
          >
            <Camera size={18} />
          </button>

          {isLoading ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem" }}>
              <div style={{
                width: 32,
                height: 32,
                border: "3px solid rgba(8, 100, 68, 0.2)",
                borderTopColor: "#086444",
                borderRadius: "50%",
                animation: "faceScanSpin 0.8s linear infinite",
              }} />
              <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--muted)", fontWeight: 500 }}>
                Scanning your face…
              </p>
            </div>
          ) : error ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem" }}>
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: "50%",
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <AlertCircle size={24} color="#991b1b" />
              </div>
              <p style={{ ...statusText, color: "#991b1b" }}>
                {error || "Face not recognized"}
              </p>
              <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--muted)" }}>
                Try again or use your password instead.
              </p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem" }}>
              <p style={sectionTitle}>Face detection status</p>
              <p style={{ ...statusText, color: status === "ready" ? "#065f46" : "#92400e" }}>
                {statusMessages[status]}
              </p>
            </div>
          )}
        </div>
      </div>

      {error && <div style={errorBox}>{error}</div>}

      {/* Action buttons */}
      {isLoading || error ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <button
            type="button"
            onClick={() => void resetAll()}
            disabled={isLoading}
            style={primaryButton(isLoading)}
          >
            {isLoading ? "Scanning…" : "Try Face ID Again"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            style={ghostButton(false)}
          >
            Cancel
          </button>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <button
            type="button"
            onClick={() => void identifyFace()}
            disabled={isIdentifying}
            style={primaryButton(isIdentifying)}
          >
            {isIdentifying ? "Recognizing…" : "Scan Face"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            style={ghostButton(false)}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
