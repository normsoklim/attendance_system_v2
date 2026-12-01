/**
 * Browser camera helpers for FaceAttend.
 *
 * Phase 3 only opens the camera and returns the raw MediaStream. Face
 * detection, landmark analysis and recognition are added in later phases.
 */

export type CameraFacingMode = "user" | "environment";

/** Error message thrown when the browser has no MediaDevices API. */
export const CAMERA_NOT_SUPPORTED = "CAMERA_NOT_SUPPORTED";

/**
 * Requests a camera stream from the browser.
 *
 * `facingMode` is passed as `ideal` (not `exact`) so the browser can fall back
 * to another camera when the preferred one is unavailable.
 */
export async function getCameraStream(
  facingMode: CameraFacingMode,
): Promise<MediaStream> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    throw new Error(CAMERA_NOT_SUPPORTED);
  }

  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 480 },
      height: { ideal: 360 },
    },
  });
}

/** Stops every track of a stream so the camera indicator turns off. */
export function stopCameraStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Maps a getUserMedia failure to a message that an employee can act on.
 * See https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia
 */
export function getCameraErrorMessage(error: unknown): string {
  const errorName = error instanceof Error ? error.name : "";
  const errorMessage = error instanceof Error ? error.message : "";

  if (errorMessage === CAMERA_NOT_SUPPORTED) {
    return "Your browser does not support camera access.";
  }

  if (errorName === "NotAllowedError" || errorName === "SecurityError") {
    return "Camera permission denied. Please allow camera access in your browser settings.";
  }

  if (errorName === "NotFoundError") {
    return "No camera was found on this device.";
  }

  if (errorName === "NotReadableError" || errorName === "AbortError") {
    return "Camera is being used by another application.";
  }

  return "Unable to open the camera. Please try again.";
}
