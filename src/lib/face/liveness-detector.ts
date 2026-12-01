// src/lib/face/liveness-detector.ts
// Phase 6 — Per-frame liveness signal checks.
//
// Answers ONE question for a single video frame: "does this frame show the
// requested action?" It reads MediaPipe FaceLandmarker output:
//   • blendshape scores for blink and smile, and
//   • the nose position relative to the eye corners for an approximate head-turn.
//
// These are HEURISTICS, not a presentation-attack-detection (PAD) model. Camera
// orientation, face angle and preview mirroring all affect the head-turn signal,
// so the thresholds below are starting values that must be calibrated on real
// employee devices.

import type { LivenessChallengeType } from "@/types/liveness";

/** Blendshape category, e.g. { categoryName: "eyeBlinkLeft", score: 0.82 }. */
type Blendshape = {
  categoryName: string;
  score: number;
};

/** A single normalised face landmark. */
type Landmark = {
  x: number;
  y: number;
  z?: number;
};

/**
 * Minimal structural view of a MediaPipe FaceLandmarker result.
 *
 * `FaceLandmarkerResult` is assignable to this shape, so callers can pass the
 * raw `detectForVideo` result straight through.
 */
type FaceResult = {
  faceLandmarks: Landmark[][];
  faceBlendshapes?: {
    categories: Blendshape[];
  }[];
};

// ── Tunables (calibrate on real devices) ─────────────────────────────────────
/** Both eyes must score above this to count as a closed-eye blink frame. */
const BLINK_CLOSED_THRESHOLD = 0.65;
/** Both smile blendshapes must score above this to count as a smile frame. */
const SMILE_THRESHOLD = 0.55;
/**
 * Normalised nose X position (relative to the eye corners) that counts as a
 * head turn. 0 = landmark 33 corner (image-left / smaller x), 1 = landmark 263
 * corner (image-right / larger x), ~0.5 = facing forward.
 *
 * NOTE: MediaPipe analyses the RAW (un-mirrored) camera frame, but the preview
 * shown to the employee is CSS-mirrored (`scaleX(-1)`). As a result, a turn
 * toward the LEFT side of the screen moves the nose toward landmark 33 (smaller
 * x -> lower ratio), and a turn toward the RIGHT side of the screen moves the
 * nose toward landmark 263 (larger x -> higher ratio). The thresholds below are
 * set to match what the employee actually sees on screen.
 */
const TURN_SCREEN_LEFT_NOSE_POSITION_MAX = 0.42;
const TURN_SCREEN_RIGHT_NOSE_POSITION_MIN = 0.58;
/** Below this, the eye-corner distance is too small to trust the ratio. */
const MIN_EYE_WIDTH = 0.01;

/** Look up a blendshape score by category name (0 when absent). */
function getBlendshapeScore(categories: Blendshape[], name: string): number {
  return categories.find((item) => item.categoryName === name)?.score ?? 0;
}

/**
 * Return true when the given frame satisfies the requested challenge.
 *
 * Requires exactly one face with blendshape data. Head-turn challenges use an
 * approximate nose-position heuristic; blink and smile use blendshape scores.
 */
export function checkLivenessAction(
  result: FaceResult,
  challenge: LivenessChallengeType,
): boolean {
  if (result.faceLandmarks.length !== 1 || !result.faceBlendshapes?.[0]) {
    return false;
  }

  const landmarks = result.faceLandmarks[0];
  const categories = result.faceBlendshapes[0].categories;

  if (challenge === "BLINK") {
    const leftBlink = getBlendshapeScore(categories, "eyeBlinkLeft");
    const rightBlink = getBlendshapeScore(categories, "eyeBlinkRight");
    return leftBlink > BLINK_CLOSED_THRESHOLD && rightBlink > BLINK_CLOSED_THRESHOLD;
  }

  if (challenge === "SMILE") {
    const leftSmile = getBlendshapeScore(categories, "mouthSmileLeft");
    const rightSmile = getBlendshapeScore(categories, "mouthSmileRight");
    return leftSmile > SMILE_THRESHOLD && rightSmile > SMILE_THRESHOLD;
  }

  // Approximate head-turn signal using the nose position relative to the eye
  // corners. MediaPipe landmark indices: 33 = left eye corner, 263 = right eye
  // corner, 1 = nose tip.
  const leftEye = landmarks[33];
  const rightEye = landmarks[263];
  const nose = landmarks[1];

  if (!leftEye || !rightEye || !nose) {
    return false;
  }

  const eyeWidth = Math.abs(rightEye.x - leftEye.x);
  if (eyeWidth < MIN_EYE_WIDTH) {
    return false;
  }

  const nosePosition = (nose.x - leftEye.x) / (rightEye.x - leftEye.x);

  if (challenge === "TURN_SCREEN_LEFT") {
    return nosePosition < TURN_SCREEN_LEFT_NOSE_POSITION_MAX;
  }

  if (challenge === "TURN_SCREEN_RIGHT") {
    return nosePosition > TURN_SCREEN_RIGHT_NOSE_POSITION_MIN;
  }

  return false;
}