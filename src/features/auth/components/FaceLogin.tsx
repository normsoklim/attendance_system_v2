"use client";

import { ScanFace, CheckCircle2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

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
import { generateLivenessChallenges } from "@/lib/face/liveness-challenges";
import { createLivenessController } from "@/lib/face/liveness-controller";
import { writeStoredSession } from "@/app/lib/session";
import type { SessionUser } from "@/shared/types";

import type { LivenessController } from "@/lib/face/liveness-controller";

import LivenessChallenge from "@/components/face/LivenessChallenge";

import type { FaceDetectionStatus } from "@/types/face";
import type { LivenessChallenge as LivenessChallengeType } from "@/types/liveness";

const statusMessages: Record<FaceDetectionStatus, string> = {
  loading: "Loading face detection…",
  "no-face": "No face detected. Position your face in the frame.",
  "multiple-faces": "Multiple faces detected. Only one person is allowed.",
  "face-too-small": "Move closer to the camera.",
  "off-center": "Please center your face.",
  "poor-lighting": "Adjust the lighting around your face.",
  ready: "Face detected. Complete the liveness check to continue.",
};

type Props = {
  /** Called with the dashboard path the app should navigate to after login. */
  onSuccess: (redirectTo: string) => void;
  /** Lets the login screen switch back to the password form. */
  onCancel: () => void;
};

/**
 * Face-scan login flow (camera → liveness → identify → choose action).
 *
 * This component drives the browser-only face capture and liveness challenge,
 * then calls two server endpoints:
 *   1. `/api/v1/auth/face/identify` — recognize the employee, get a pending token.
 *   2. `/api/v1/auth/face/complete` — redeem the token, create the session and,
 *      if chosen, record attendance.
 *
 * After recognition the employee picks "Login Only" or "Login + Attendance".
 * The server decides which attendance event (if any) applies.
 *
 * SECURITY NOTE: Liveness here is a client-side convenience only. The server
 * trusts the submitted descriptor. Production requires server-side recognition
 * and presentation-attack detection.
 */
export default function FaceLogin({ onSuccess, onCancel }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const frameRef = useRef<number | null>(null);

  const livenessControllerRef = useRef<LivenessController | null>(null);
  const livenessPassedRef = useRef(false);

  const [isRunning, setIsRunning] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [status, setStatus] = useState<FaceDetectionStatus>("loading");

  const [challenges, setChallenges] = useState<LivenessChallengeType[]>([]);
  const [challengeIndex, setChallengeIndex] = useState(0);
  const [livenessPassed, setLivenessPassed] = useState(false);

  const [error, setError] = useState("");
  const [isIdentifying, setIsIdentifying] = useState(false);

  const [pendingToken, setPendingToken] = useState("");
  const [employee, setEmployee] = useState<{
    fullName: string;
    email: string;
  } | null>(null);

  const [completingAction, setCompletingAction] = useState<
    "LOGIN_ONLY" | "LOGIN_WITH_ATTENDANCE" | null
  >(null);
  const [completeError, setCompleteError] = useState("");

  // Release camera, model and animation frame on unmount.
  useEffect(() => {
    return () => {
      stopCameraStream(streamRef.current);
      landmarkerRef.current?.close();

      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, []);

  // Detection loop: runs only while the camera is active.
  useEffect(() => {
    if (!isRunning) return;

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

          if (livenessControllerRef.current && !livenessPassedRef.current) {
            const progress = livenessControllerRef.current.processFrame(result);

            setChallengeIndex(progress.currentIndex);

            if (progress.completed) {
              livenessPassedRef.current = true;
              setLivenessPassed(true);
            }
          }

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
          setError("Face detection failed. Please restart the camera.");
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
  }, [isRunning]);

  async function startCamera() {
    setIsLoading(true);
    setError("");

    stopCameraStream(streamRef.current);
    streamRef.current = null;

    landmarkerRef.current?.close();
    landmarkerRef.current = null;

    setIsRunning(false);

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

      const landmarker = await createFaceLandmarker();

      landmarkerRef.current = landmarker;

      // Load face recognition models so identification works immediately.
      await loadFaceRecognitionModels((label) => {
        setStatus("loading" as FaceDetectionStatus);
      });

      setStatus("no-face");
      setIsRunning(true);
    } catch (err) {
      stopCameraStream(streamRef.current);
      streamRef.current = null;

      landmarkerRef.current?.close();
      landmarkerRef.current = null;

      const errorMessage = err instanceof Error ? err.message : "";

      if (errorMessage === "HTTPS_REQUIRED") {
        setError("Use HTTPS or localhost to access the camera.");
      } else {
        setError(getCameraErrorMessage(err));
      }
    } finally {
      setIsLoading(false);
    }
  }

  function stopCamera() {
    stopCameraStream(streamRef.current);
    streamRef.current = null;

    landmarkerRef.current?.close();
    landmarkerRef.current = null;

    livenessControllerRef.current = null;
    livenessPassedRef.current = false;
    setChallenges([]);
    setChallengeIndex(0);
    setLivenessPassed(false);

    setIsRunning(false);
    setStatus("loading");

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    if (canvasRef.current) {
      const context = canvasRef.current.getContext("2d");
      context?.clearRect(
        0,
        0,
        canvasRef.current.width,
        canvasRef.current.height
      );
    }
  }

  // Front-facing camera only — no back-camera switch for faster login.
  function switchCamera() {
    // No-op: front face is the only supported camera for face login.
  }

  function startLivenessCheck() {
    const newChallenges = generateLivenessChallenges();

    setChallenges(newChallenges);
    setChallengeIndex(0);
    setLivenessPassed(false);
    setError("");

    livenessPassedRef.current = false;
    livenessControllerRef.current = createLivenessController(newChallenges);
  }

  /**
   * Generates a descriptor from the live camera and asks the server to identify
   * the employee. On success, stores the pending token and shows the two options.
   */
  async function identifyFace() {
    if (isIdentifying) return;

    const video = videoRef.current;

    if (!video) {
      setError("Camera is not ready");
      return;
    }

    setIsIdentifying(true);
    setError("");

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
      setError(err instanceof Error ? err.message : "Face recognition failed");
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

      const redirectTo =
        result.data.user.role === "boss" ||
        result.data.user.role === "hr" ||
        result.data.user.role === "super_admin"
          ? "/dashboard"
          : "/dashboard";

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
  }

  // ── Shared style helpers (colors unchanged) ──────────────────────────────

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

  // Compact button styles for the camera overlay (smaller than main buttons)
  const compactButton = (disabled: boolean) =>
    ({
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: "0.4rem",
      padding: "0.55rem 0.85rem",
      borderRadius: "10px",
      border: "none",
      background: disabled
        ? "#c4dbd0"
        : "linear-gradient(135deg, #086444, #0a8a5a)",
      color: "#ffffff",
      fontSize: "0.8rem",
      fontWeight: 700,
      cursor: disabled ? "not-allowed" : "pointer",
      opacity: disabled ? 0.6 : 1,
      transition: "all 150ms ease",
      boxShadow: disabled ? "none" : "0 4px 12px rgba(8, 100, 68, 0.3)",
    } as React.CSSProperties);

  const compactOutlineButton = (disabled: boolean) =>
    ({
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: "0.4rem",
      padding: "0.5rem 0.8rem",
      borderRadius: "10px",
      border: "1.5px solid var(--line)",
      background: "var(--surface)",
      color: "var(--ink)",
      fontSize: "0.78rem",
      fontWeight: 600,
      cursor: disabled ? "not-allowed" : "pointer",
      opacity: disabled ? 0.5 : 1,
      transition: "all 150ms ease",
    } as React.CSSProperties);

  const compactGhostButton = (disabled: boolean) =>
    ({
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: "0.4rem",
      padding: "0.45rem 0.75rem",
      borderRadius: "10px",
      border: "1.5px solid var(--line)",
      background: "transparent",
      color: "var(--muted)",
      fontSize: "0.78rem",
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

  // Camera preview area styles
  const cameraPreview = {
    position: "relative",
    aspectRatio: "3 / 4",
    overflow: "hidden",
    borderRadius: "16px",
    background: "#0b1412",
    border: "1px solid var(--line)",
    boxShadow: "0 1px 3px rgba(0,0,0,0.06), 0 4px 12px rgba(0,0,0,0.04)",
  } as React.CSSProperties;

  const cameraEmpty = {
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.75rem",
    textAlign: "center",
    color: "rgba(255, 255, 255, 0.9)",
    padding: "2rem",
  } as React.CSSProperties;

  const cameraEmptyIcon = {
    width: 48,
    height: 48,
    color: "rgba(255, 255, 255, 0.9)",
    filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.3))",
  } as React.CSSProperties;

  const cameraEmptyTitle = {
    margin: 0,
    fontSize: "1.1rem",
    fontWeight: 800,
    color: "#ffffff",
    letterSpacing: "-0.01em",
  } as React.CSSProperties;

  const cameraEmptySub = {
    margin: 0,
    fontSize: "0.85rem",
    color: "rgba(255, 255, 255, 0.75)",
    fontWeight: 500,
    lineHeight: 1.4,
  } as React.CSSProperties;

  const cameraActiveBadge = {
    position: "absolute",
    left: "1rem",
    bottom: "1rem",
    display: "inline-flex",
    alignItems: "center",
    gap: "0.5rem",
    padding: "0.55rem 0.9rem",
    borderRadius: 999,
    background: "rgba(0, 0, 0, 0.55)",
    border: "1px solid rgba(255, 255, 255, 0.18)",
    color: "#ffffff",
    fontSize: "0.75rem",
    fontWeight: 700,
    backdropFilter: "blur(6px)",
  } as React.CSSProperties;

  // Action buttons overlaid at the top of the camera preview
  const cameraButtons = {
    position: "absolute",
    top: "0.75rem",
    left: "50%",
    transform: "translateX(-50%)",
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
    zIndex: 10,
    width: "90%",
    maxWidth: 320,
  } as React.CSSProperties;

  const cameraButtonRow = {
    display: "flex",
    gap: "0.5rem",
  } as React.CSSProperties;

  const statusCard = {
    ...card,
    padding: "1rem 1.25rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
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

  // Step 2: the live camera + liveness + identify flow.
  return (
    <div className="space-y-4">
        <div style={statusCard}>
        <p style={sectionTitle}>Face detection status</p>
        <p
          style={{
            ...statusText,
            color: status === "ready" ? "#065f46" : "#92400e",
          }}
        >
          {statusMessages[status]}
        </p>
      </div>

      {isRunning && (
        <div className="space-y-4">
          <LivenessChallenge
            challenges={challenges}
            currentIndex={challengeIndex}
            passed={livenessPassed}
            onStart={startLivenessCheck}
            onRetry={startLivenessCheck}
            onClose={onCancel}
          />

          {!livenessPassed && (
            <p
              style={{
                margin: 0,
                fontSize: "0.8rem",
                color: "var(--muted)",
                textAlign: "center",
                lineHeight: 1.4,
              }}
            >
              Complete the liveness check to enable face identification.
            </p>
          )}
        </div>
      )}

      {error && <div style={errorBox}>{error}</div>}
      <div style={cameraPreview}>
        <div style={cameraButtons}>
          {!isRunning ? (
            <button
              type="button"
              onClick={() => void startCamera()}
              disabled={isLoading}
              style={compactButton(isLoading)}
            >
              {isLoading ? "Loading…" : "Start face login"}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void identifyFace()}
                disabled={!livenessPassed || isIdentifying}
                style={compactButton(!livenessPassed || isIdentifying)}
              >
                {isIdentifying ? "Recognizing…" : "Identify my face"}
              </button>

              <div style={cameraButtonRow}>
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  disabled={isLoading}
                  style={{ ...compactOutlineButton(isLoading), flex: 1 }}
                >
                  Restart camera
                </button>

                <button
                  type="button"
                  onClick={stopCamera}
                  style={{ ...compactGhostButton(false), flex: 1 }}
                >
                  Stop camera
                </button>
              </div>
            </>
          )}
        </div>

        {isRunning && (
          <div style={cameraActiveBadge}>
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: "#22c55e",
                display: "inline-block",
                animation: "pulse 2s infinite",
              }}
            />
            Face detection active
          </div>
        )}

        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          aria-label="Live face login preview"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: "scaleX(-1)",
          }}
        />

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

        {!isRunning && (
          <div style={cameraEmpty}>
            <ScanFace size={48} strokeWidth={2} style={cameraEmptyIcon} />
            <p style={cameraEmptyTitle}>Face Scan Login</p>
            <p style={cameraEmptySub}>
              Enable your camera to start face login.
            </p>
          </div>
        )}
      </div>

      

      {/* Cancel button at the bottom */}
      <button type="button" onClick={onCancel} style={ghostButton(false)}>
        Use password instead
      </button>
    </div>
  );
}
