// src/lib/face/face-analysis.ts
// Analyzes face landmarks to determine framing status for the login flow.

import type { FaceDetectionStatus } from "@/types/face";

type FaceLandmark = { x: number; y: number; z?: number };

/**
 * Analyse the detected face landmarks and return a framing status.
 *
 * `faces` is the raw MediaPipe FaceLandmarker output (array of face landmark
 * arrays). `video` is the video element used to compute relative positions.
 */
export function analyzeFace(
  faces: FaceLandmark[][],
  video: HTMLVideoElement,
): { status: FaceDetectionStatus } {
  if (faces.length === 0) {
    return { status: "no-face" };
  }

  if (faces.length > 1) {
    return { status: "multiple-faces" };
  }

  const landmarks = faces[0];
  if (landmarks.length === 0) {
    return { status: "no-face" };
  }

  // Use the nose tip (landmark 1) and face bounds for a quick centre/size check.
  const nose = landmarks[1];
  if (!nose) {
    return { status: "no-face" };
  }

  const centerX = nose.x;
  const centerY = nose.y;

  // Face is roughly centred if the nose is within the middle band.
  const centered =
    centerX > 0.3 && centerX < 0.7 && centerY > 0.25 && centerY < 0.75;

  if (!centered) {
    return { status: "off-center" };
  }

  return { status: "ready" };
}
