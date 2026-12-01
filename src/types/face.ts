/**
 * Shared types for the face detection and enrollment flow.
 *
 * These types keep the camera, face detection and enrollment code organized and
 * decoupled from the MediaPipe implementation details.
 */

/**
 * The outcome of analyzing a single camera frame.
 *
 * - `loading`        – the detector/model is still initializing.
 * - `no-face`        – no face was found in the frame.
 * - `multiple-faces` – more than one face was found (rejected).
 * - `face-too-small` – the face is detected but too far from the camera.
 * - `off-center`     – the face is not centered inside the frame.
 * - `poor-lighting`  – the frame is too dark or too bright.
 * - `ready`          – the face passed every basic quality check.
 */
export type FaceDetectionStatus =
  | "loading"
  | "no-face"
  | "multiple-faces"
  | "face-too-small"
  | "off-center"
  | "poor-lighting"
  | "ready";

/**
 * A single captured enrollment photograph held in browser memory.
 *
 * The `image` Blob is never uploaded during Phase 4 — it only powers the local
 * preview. Phase 5 will turn samples into encrypted face templates.
 */
export type EnrollmentSample = {
  id: number;
  label: string;
  previewUrl: string;
  image: Blob;
};

/**
 * The result of analyzing one frame for a single detected face.
 *
 * `faceWidth` / `faceHeight` are normalized (0..1) bounding-box dimensions
 * relative to the video frame.
 */
export type FaceAnalysis = {
  faceCount: number;
  status: FaceDetectionStatus;
  faceWidth: number;
  faceHeight: number;
};
