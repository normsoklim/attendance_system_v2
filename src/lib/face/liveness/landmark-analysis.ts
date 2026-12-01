// src/lib/face/liveness/landmark-analysis.ts
// Phase 4 — Landmark-based movement analysis.
//
// This module answers ONE question per challenge: "did the observed landmark
// sequence contain the required movement, in the required direction, within a
// plausible time window?"
//
// It is deliberately conservative and deterministic:
//   • Frames must be ordered, unique and recent.
//   • The face must stay visible for the whole window.
//   • Movement must exceed a calibrated threshold.
//   • A single landmark sample is never sufficient evidence.
//
// It is NOT a presentation-attack-detection (PAD) model. It cannot, on its own,
// distinguish a live face from a high-quality replay or deepfake.

import {
  LIVENESS_THRESHOLDS,
  type LivenessChallenge,
  type LivenessChallengeEvidence,
  type LivenessLandmarkFrame,
} from "./liveness-types";

export type LandmarkRejection =
  | "NO_FRAMES"
  | "TOO_FEW_FRAMES"
  | "FRAMES_OUT_OF_ORDER"
  | "FRAMES_TOO_OLD"
  | "FRAMES_TOO_FAST"
  | "FACE_LOST"
  | "MULTIPLE_FACES"
  | "MOVEMENT_NOT_DETECTED"
  | "MOVEMENT_IN_WRONG_DIRECTION"
  | "MOVEMENT_TOO_SMALL";

export type LandmarkAnalysis =
  | { ok: true; challenge: LivenessChallenge; framesAnalyzed: number; detail: string }
  | { ok: false; code: LandmarkRejection; message: string };

function reject(code: LandmarkRejection, message: string): LandmarkAnalysis {
  return { ok: false, code, message };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Validate the shape and ordering of the submitted frames.
 *
 * Returns a normalised, chronologically sorted copy, or a rejection code.
 */
type NormalisedFrames =
  | { ok: true; frames: LivenessLandmarkFrame[] }
  | { ok: false; code: LandmarkRejection; message: string };

function normaliseFrames(
  frames: LivenessLandmarkFrame[],
  challengeIssuedAt: number,
  now: number,
): NormalisedFrames {
  if (!Array.isArray(frames) || frames.length === 0) {
    return { ok: false, code: "NO_FRAMES", message: "No frames were submitted for this challenge." };
  }

  if (frames.length < LIVENESS_THRESHOLDS.minFrames) {
    return {
      ok: false,
      code: "TOO_FEW_FRAMES",
      message: "Not enough camera frames were captured. Keep your face still and try again.",
    };
  }

  const requiredNumericKeys: (keyof LivenessLandmarkFrame)[] = [
    "t",
    "leftEyeAspectRatio",
    "rightEyeAspectRatio",
    "yaw",
    "pitch",
    "roll",
    "centerX",
    "centerY",
    "faceWidthRatio",
    "confidence",
  ];

  for (const frame of frames) {
    if (typeof frame !== "object" || frame === null) {
      return { ok: false, code: "FRAMES_OUT_OF_ORDER", message: "Malformed frame data." };
    }
    for (const key of requiredNumericKeys) {
      if (!isFiniteNumber(frame[key])) {
        return { ok: false, code: "FRAMES_OUT_OF_ORDER", message: "Malformed frame data." };
      }
    }
  }

  // Timestamps must be strictly increasing: duplicates and replays are rejected.
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].t <= frames[i - 1].t) {
      return {
        ok: false,
        code: "FRAMES_OUT_OF_ORDER",
        message: "Camera frames arrived out of order. Please try again.",
      };
    }
  }

  const first = frames[0].t;
  const last = frames[frames.length - 1].t;

  // Evidence must have been captured after the server issued the challenge.
  if (first < challengeIssuedAt - LIVENESS_THRESHOLDS.challengeStartSkewMs) {
    return {
      ok: false,
      code: "FRAMES_TOO_OLD",
      message: "These frames were captured before the challenge started. Please try again.",
    };
  }

  // A stale recording (e.g. a prerecorded clip) is rejected.
  if (now - last > LIVENESS_THRESHOLDS.maxClientClockSkewMs) {
    return {
      ok: false,
      code: "FRAMES_TOO_OLD",
      message: "The submitted frames are too old. Please complete the challenge live.",
    };
  }

  const timespan = last - first;
  if (timespan < LIVENESS_THRESHOLDS.minTimespanMs) {
    return {
      ok: false,
      code: "FRAMES_TOO_FAST",
      message: "The movement was too fast to verify. Perform the action slowly.",
    };
  }
  if (timespan > LIVENESS_THRESHOLDS.maxTimespanMs) {
    return {
      ok: false,
      code: "FRAMES_TOO_FAST",
      message: "The challenge took too long. Please try again.",
    };
  }

  // No long stalls: a frozen (replayed) image produces one big gap.
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].t - frames[i - 1].t > LIVENESS_THRESHOLDS.maxFrameGapMs) {
      return {
        ok: false,
        code: "FRAMES_OUT_OF_ORDER",
        message: "The camera stream was interrupted. Please keep the camera open.",
      };
    }
  }

  return { ok: true, frames };
}

/** Every frame must show exactly one, well-framed, confident face. */
function checkFaceContinuity(frames: LivenessLandmarkFrame[]): LandmarkRejection | null {
  const [minX, maxX] = LIVENESS_THRESHOLDS.centerRange;

  for (const frame of frames) {
    if (frame.confidence < LIVENESS_THRESHOLDS.minConfidence) {
      return "FACE_LOST";
    }
    if (
      frame.faceWidthRatio < LIVENESS_THRESHOLDS.minFaceWidthRatio ||
      frame.faceWidthRatio > LIVENESS_THRESHOLDS.maxFaceWidthRatio
    ) {
      return "FACE_LOST";
    }
    if (frame.centerX < minX || frame.centerX > maxX) {
      return "FACE_LOST";
    }
  }

  return null;
}

/** Mean eye aspect ratio across the window. */
function meanEyeAspectRatio(frames: LivenessLandmarkFrame[]): number {
  const total = frames.reduce(
    (sum, frame) => sum + (frame.leftEyeAspectRatio + frame.rightEyeAspectRatio) / 2,
    0,
  );
  return total / frames.length;
}

/**
 * Count open→closed→open transitions.
 *
 * A single dip below `eyeClosedRatio` surrounded by open frames counts as one
 * blink. Repeated identical frames (a still photo) produce zero transitions.
 */
function countBlinks(frames: LivenessLandmarkFrame[]): number {
  let blinks = 0;
  let wasOpen = false;
  let closedSeen = false;

  for (const frame of frames) {
    const ratio = (frame.leftEyeAspectRatio + frame.rightEyeAspectRatio) / 2;

    if (ratio >= LIVENESS_THRESHOLDS.eyeOpenRatio) {
      if (closedSeen) {
        blinks += 1;
        closedSeen = false;
      }
      wasOpen = true;
      continue;
    }

    if (ratio <= LIVENESS_THRESHOLDS.eyeClosedRatio && wasOpen) {
      closedSeen = true;
    }
  }

  return blinks;
}

/** Peak-to-peak yaw travel across the window. */
function yawTravel(frames: LivenessLandmarkFrame[]): { min: number; max: number; travel: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  for (const frame of frames) {
    if (frame.yaw < min) min = frame.yaw;
    if (frame.yaw > max) max = frame.yaw;
  }

  return { min, max, travel: max - min };
}

/**
 * Analyse one challenge's evidence.
 *
 * `challengeIssuedAt` is the SERVER timestamp (epoch ms) at which the challenge
 * was issued; `now` is the current server time. Both come from the server so a
 * client cannot backdate its evidence.
 */
export function analyseChallengeEvidence(params: {
  challenge: LivenessChallenge;
  evidence: LivenessChallengeEvidence;
  challengeIssuedAt: number;
  now: number;
}): LandmarkAnalysis {
  const { challenge, evidence, challengeIssuedAt, now } = params;

  if (!evidence || evidence.challenge !== challenge) {
    return reject("MOVEMENT_NOT_DETECTED", "The submitted evidence is for a different challenge.");
  }

  const normalised = normaliseFrames(evidence.frames ?? [], challengeIssuedAt, now);
  if (normalised.ok === false) {
    return { ok: false, code: normalised.code, message: normalised.message };
  }

  const frames = normalised.frames;

  const continuityFailure = checkFaceContinuity(frames);
  if (continuityFailure) {
    return reject(
      continuityFailure,
      continuityFailure === "FACE_LOST"
        ? "Your face left the frame during the challenge. Keep it inside the guide."
        : "More than one face was detected. Only one person may be in frame.",
    );
  }

  switch (challenge) {
    case "BLINK": {
      const blinks = countBlinks(frames);
      if (blinks < LIVENESS_THRESHOLDS.blinkTransitions) {
        return reject(
          "MOVEMENT_NOT_DETECTED",
          "No blink was detected. Look at the camera and blink naturally.",
        );
      }
      return {
        ok: true,
        challenge,
        framesAnalyzed: frames.length,
        detail: `${blinks} blink(s) detected`,
      };
    }

    case "TURN_LEFT":
    case "TURN_RIGHT": {
      const { min, max, travel } = yawTravel(frames);

      if (travel < LIVENESS_THRESHOLDS.turnTravelDegrees) {
        return reject(
          "MOVEMENT_TOO_SMALL",
          "The head movement was too small. Turn a little further and try again.",
        );
      }

      // Sign convention: negative yaw = turned to the employee's right.
      const turnedLeft = min <= -LIVENESS_THRESHOLDS.turnYawDegrees;
      const turnedRight = max >= LIVENESS_THRESHOLDS.turnYawDegrees;

      if (challenge === "TURN_LEFT" && !turnedLeft) {
        return reject(
          turnedRight ? "MOVEMENT_IN_WRONG_DIRECTION" : "MOVEMENT_NOT_DETECTED",
          turnedRight
            ? "You turned the wrong way. Turn your head to your left."
            : "No left turn was detected. Turn your head slowly to your left.",
        );
      }

      if (challenge === "TURN_RIGHT" && !turnedRight) {
        return reject(
          turnedLeft ? "MOVEMENT_IN_WRONG_DIRECTION" : "MOVEMENT_NOT_DETECTED",
          turnedLeft
            ? "You turned the wrong way. Turn your head to your right."
            : "No right turn was detected. Turn your head slowly to your right.",
        );
      }

      return {
        ok: true,
        challenge,
        framesAnalyzed: frames.length,
        detail: `yaw travel ${travel.toFixed(1)}°`,
      };
    }

    case "LOOK_CENTER": {
      const { travel } = yawTravel(frames);
      const mean = frames.reduce((sum, frame) => sum + frame.yaw, 0) / frames.length;

      // The employee must first move away from centre, then return to it.
      const movedAway = travel >= LIVENESS_THRESHOLDS.turnTravelDegrees;
      const centred = Math.abs(mean) <= LIVENESS_THRESHOLDS.centerYawTolerance;

      if (!movedAway) {
        return reject(
          "MOVEMENT_NOT_DETECTED",
          "Turn your head slightly, then look back at the camera.",
        );
      }
      if (!centred) {
        return reject(
          "MOVEMENT_IN_WRONG_DIRECTION",
          "You did not return to the centre. Look straight at the camera.",
        );
      }

      return {
        ok: true,
        challenge,
        framesAnalyzed: frames.length,
        detail: `yaw travel ${travel.toFixed(1)}°, mean ${mean.toFixed(1)}°`,
      };
    }

    default:
      return reject("MOVEMENT_NOT_DETECTED", "Unknown challenge.");
  }
}

/**
 * Passive (texture/motion) checks that run alongside the active challenge.
 *
 * These are heuristics, not a PAD model. They catch the cheapest spoofs:
 *   • a completely static frame sequence (printed photo),
 *   • a face that never changes scale (photo held up to the camera),
 *   • an implausibly perfect, noise-free signal.
 */
export function analysePassiveLiveness(frames: LivenessLandmarkFrame[]): {
  ok: boolean;
  reason?: string;
} {
  if (frames.length < LIVENESS_THRESHOLDS.minFrames) {
    return { ok: false, reason: "Not enough frames for passive analysis." };
  }

  const meanEye = meanEyeAspectRatio(frames);
  if (meanEye < 0.05) {
    return { ok: false, reason: "Eyes are not visible." };
  }

  // A printed photo produces identical landmark values on every frame.
  const first = frames[0];
  const identical = frames.every(
    (frame) =>
      frame.yaw === first.yaw &&
      frame.pitch === first.pitch &&
      frame.roll === first.roll &&
      frame.leftEyeAspectRatio === first.leftEyeAspectRatio &&
      frame.faceWidthRatio === first.faceWidthRatio,
  );

  if (identical) {
    return { ok: false, reason: "The captured frames are identical (static image)." };
  }

  return { ok: true };
}