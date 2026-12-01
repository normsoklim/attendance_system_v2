// src/lib/face/liveness/liveness-types.ts
// Phase 4 — Face liveness contracts.
//
// These types are shared by the browser (challenge UI + landmark capture) and
// the server (challenge generation, evidence validation, session state).
//
// Security model:
//   • The server decides WHICH challenges are required and in WHICH order.
//   • The browser only learns the CURRENT challenge and submits timestamped
//     landmark evidence for it.
//   • A client-submitted list of "completed challenges" is never trusted.

/** The individual liveness actions the server may request. */
export type LivenessChallenge = "BLINK" | "TURN_LEFT" | "TURN_RIGHT" | "LOOK_CENTER";

/** Lifecycle of a liveness session. */
export type LivenessSessionStatus =
  | "PENDING"
  | "IN_PROGRESS"
  | "PASSED"
  | "FAILED"
  | "EXPIRED";

/** Human-facing instruction for a challenge. */
export const LIVENESS_CHALLENGE_INSTRUCTIONS: Record<LivenessChallenge, string> = {
  BLINK: "Blink your eyes naturally, twice.",
  TURN_LEFT: "Slowly turn your head to your left.",
  TURN_RIGHT: "Slowly turn your head to your right.",
  LOOK_CENTER: "Look straight back at the camera.",
} as const;

/** Short labels used in progress chips. */
export const LIVENESS_CHALLENGE_LABELS: Record<LivenessChallenge, string> = {
  BLINK: "Blink",
  TURN_LEFT: "Turn left",
  TURN_RIGHT: "Turn right",
  LOOK_CENTER: "Look center",
} as const;

/**
 * One timestamped landmark observation captured in the browser.
 *
 * Coordinates are normalised (0–1) against the video frame and already
 * de-mirrored, so the server sees the same space as the employee.
 */
export type LivenessLandmarkFrame = {
  /** Monotonic capture timestamp in milliseconds (performance.now()). */
  t: number;
  /** Left eye aspect ratio (closed eye → near 0). */
  leftEyeAspectRatio: number;
  /** Right eye aspect ratio. */
  rightEyeAspectRatio: number;
  /** Head yaw in degrees; negative = turned to the employee's right. */
  yaw: number;
  /** Head pitch in degrees; positive = chin down. */
  pitch: number;
  /** Head roll in degrees. */
  roll: number;
  /** Face centre X (0–1, de-mirrored). */
  centerX: number;
  /** Face centre Y (0–1). */
  centerY: number;
  /** Face width as a fraction of the frame width. */
  faceWidthRatio: number;
  /** Detector confidence (0–1). */
  confidence: number;
};

/** Evidence the browser submits for one challenge. */
export type LivenessChallengeEvidence = {
  challenge: LivenessChallenge;
  /** Frames captured AFTER the server issued this challenge. */
  frames: LivenessLandmarkFrame[];
};

/** Server-side session snapshot returned to the browser. */
export type LivenessSession = {
  sessionId: string;
  challenges: LivenessChallenge[];
  currentChallengeIndex: number;
  status: LivenessSessionStatus;
  /** Unix epoch milliseconds. */
  expiresAt: number;
};

/** Reason codes for a rejected liveness submission. */
export type LivenessRejection =
  | "SESSION_NOT_FOUND"
  | "SESSION_EXPIRED"
  | "SESSION_ALREADY_CONSUMED"
  | "SESSION_NOT_IN_PROGRESS"
  | "TOO_MANY_ATTEMPTS"
  | "WRONG_CHALLENGE"
  | "NO_FRAMES"
  | "TOO_FEW_FRAMES"
  | "FRAMES_OUT_OF_ORDER"
  | "FRAMES_TOO_OLD"
  | "FRAMES_TOO_FAST"
  | "FACE_LOST"
  | "MULTIPLE_FACES"
  | "MOVEMENT_NOT_DETECTED"
  | "MOVEMENT_IN_WRONG_DIRECTION"
  | "MOVEMENT_TOO_SMALL"
  | "INTERNAL_ERROR";

export type LivenessSubmitSuccess = {
  success: true;
  data: {
    /** True when every required challenge has now passed. */
    passed: boolean;
    status: LivenessSessionStatus;
    currentChallengeIndex: number;
    /** The next challenge, or null when the session is complete. */
    nextChallenge: LivenessChallenge | null;
    /** Challenges already accepted by the server. */
    completed: LivenessChallenge[];
  };
};

export type LivenessSubmitFailure = {
  success: false;
  code: LivenessRejection;
  message: string;
};

export type LivenessSubmitResult = LivenessSubmitSuccess | LivenessSubmitFailure;

/**
 * Calibrated thresholds for landmark analysis.
 *
 * These are starting values: they must be re-calibrated against real employee
 * devices (camera quality, distance, lighting) before production use. They are
 * deliberately conservative — a false "spoof" is safer than a false "live".
 */
export const LIVENESS_THRESHOLDS = {
  /** Eye aspect ratio below this counts as "eye closed". */
  eyeClosedRatio: 0.19,
  /** Eye aspect ratio above this counts as "eye open". */
  eyeOpenRatio: 0.26,
  /** Minimum number of closed→open transitions required for a blink. */
  blinkTransitions: 1,
  /** Minimum absolute yaw (degrees) that counts as a real head turn. */
  turnYawDegrees: 12,
  /** Yaw (degrees) considered "facing the camera". */
  centerYawTolerance: 8,
  /** Minimum peak-to-peak yaw (degrees) across a turn window. */
  turnTravelDegrees: 10,
  /** Minimum number of frames required for any challenge. */
  minFrames: 6,
  /** Minimum timespan (ms) covered by the frames of one challenge. */
  minTimespanMs: 350,
  /** Maximum timespan (ms) — a challenge must not be replayed slowly. */
  maxTimespanMs: 12_000,
  /** Maximum gap (ms) allowed between two consecutive frames. */
  maxFrameGapMs: 700,
  /** Frames captured before the challenge was issued are rejected. */
  challengeStartSkewMs: 250,
  /** Face width outside this range means the employee moved away. */
  minFaceWidthRatio: 0.18,
  maxFaceWidthRatio: 0.75,
  /** Face centre must stay inside this range during a challenge. */
  centerRange: [0.2, 0.8] as const,
  /** Minimum detector confidence for a usable frame. */
  minConfidence: 0.5,
  /** Maximum accepted clock skew (ms) between client and server. */
  maxClientClockSkewMs: 10_000,
} as const;

/** Explicit non-goals, kept here so later phases cannot over-claim. */
export const LIVENESS_PHASE_4_LIMITATIONS = [
  "Active challenges prove motion, not identity — recognition is a separate check.",
  "A determined attacker with a replay or deepfake can imitate head movement.",
  "No trained presentation-attack-detection (PAD) model is included yet.",
  "Thresholds are uncalibrated defaults and must be tuned on real devices.",
] as const;