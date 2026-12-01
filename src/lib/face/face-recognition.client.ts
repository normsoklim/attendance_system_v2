// src/lib/face/face-recognition.client.ts
// Browser-side face descriptor generation.
//
// This module runs the face-api.js models bundled in
// `public/models/face-recognition/` to turn a camera frame into a 128-dimension
// face descriptor (a biometric embedding). That descriptor is what the server
// compares against the encrypted template stored on the employee's FaceProfile.
//
// Design notes:
//   • The face-api runtime (which bundles TensorFlow.js) is imported lazily with
//     a dynamic import() so it is NEVER evaluated during server-side rendering.
//     Every function here touches browser globals only and is safe to call from
//     client components.
//   • Models are loaded once and cached. The heavy `face_recognition_model`
//     (~6 MB) is fetched from the app's own origin (`/models/face-recognition`),
//     so no third-party CDN is involved.
//   • Detection uses the bundled TinyFaceDetector for speed, then the 68-point
//     landmark model to align the face before the recognition network produces
//     the descriptor.

import {
  FACE_DESCRIPTOR_DIMENSIONS,
  FACE_RECOGNITION_MODEL_DIR,
  FACE_RECOGNITION_MODEL_VERSION,
} from "./face-constants";

// Re-exported so existing imports from this module keep working; the single
// source of truth now lives in ./face-constants (safe for server import too).
export {
  FACE_DESCRIPTOR_DIMENSIONS,
  FACE_RECOGNITION_MODEL_DIR,
  FACE_RECOGNITION_MODEL_VERSION,
};

/** Axis-aligned face bounding box, in source-image pixels. */
export type FaceBox = { x: number; y: number; width: number; height: number };

/** A single detected face with its descriptor. */
export type DetectedFace = {
  descriptor: number[];
  box: FaceBox;
  /** Detector confidence in [0, 1]. */
  score: number;
};

export type FaceDetectionFailureReason =
  | "NOT_LOADED"
  | "NO_FACE"
  | "MULTIPLE_FACES"
  | "ENGINE_ERROR";

export type FaceDetectionOutcome =
  | { ok: true; face: DetectedFace }
  | { ok: false; reason: FaceDetectionFailureReason; message: string };

/** Anything face-api can run detection on. */
export type FaceDetectionSource =
  | HTMLVideoElement
  | HTMLCanvasElement
  | HTMLImageElement
  | ImageBitmap;

/**
 * Combine several 128-D descriptors into one L2-normalised face template.
 *
 * Averaging smooths out capture noise (pose, lighting, expression) across the
 * enrolment samples. The result is normalised so that cosine similarity against
 * a live descriptor is equivalent to a dot product and the stored template is
 * comparable across captures.
 *
 * Throws on empty input, wrong dimensionality, non-finite values, or a
 * degenerate (zero-length) average — callers should treat enrolment as failed
 * rather than storing an unusable template.
 */
export function averageDescriptors(descriptors: number[][]): number[] {
  if (!Array.isArray(descriptors) || descriptors.length === 0) {
    throw new Error("NO_DESCRIPTORS");
  }

  const valid = descriptors.every(
    (descriptor) =>
      Array.isArray(descriptor) &&
      descriptor.length === FACE_DESCRIPTOR_DIMENSIONS &&
      descriptor.every((value) => typeof value === "number" && Number.isFinite(value)),
  );

  if (!valid) {
    throw new Error("INVALID_DESCRIPTOR_LENGTH");
  }

  const average = Array.from({ length: FACE_DESCRIPTOR_DIMENSIONS }, (_, index) =>
    descriptors.reduce((sum, descriptor) => sum + descriptor[index], 0) / descriptors.length,
  );

  const magnitude = Math.sqrt(
    average.reduce((sum, value) => sum + value * value, 0),
  );

  if (!Number.isFinite(magnitude) || magnitude === 0) {
    throw new Error("INVALID_DESCRIPTOR");
  }

  return average.map((value) => value / magnitude);
}

type FaceApiModule = typeof import("@vladmandic/face-api");

let faceApiPromise: Promise<FaceApiModule> | null = null;
let loadPromise: Promise<void> | null = null;
let modelsReady = false;

/** True when the current runtime can run in-browser face recognition. */
export function isFaceRecognitionSupported(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

/** True once the models have finished loading (and descriptors can be made). */
export function areFaceRecognitionModelsReady(): boolean {
  return modelsReady;
}

async function getFaceApi(): Promise<FaceApiModule> {
  if (!faceApiPromise) {
    // Dynamic import keeps TensorFlow.js out of the server bundle and out of the
    // initial page load. It is only fetched the first time recognition is used.
    faceApiPromise = import("@vladmandic/face-api");
  }
  return faceApiPromise;
}

/**
 * Minimal view of the bundled TensorFlow.js engine. face-api re-exports tfjs,
 * but its bundled .d.ts references tfjs types that are not installed as a
 * direct dependency, so we reach the two methods we need through this narrow
 * interface.
 */
type TfEngine = {
  setBackend?: (name: string) => Promise<boolean> | boolean;
  ready?: () => Promise<void>;
};

async function setBackend(faceapi: FaceApiModule): Promise<void> {
  const tfEngine = (faceapi as unknown as { tf?: TfEngine }).tf;
  if (!tfEngine?.setBackend) return;

  // Prefer the GPU; fall back to the CPU backend on any failure.
  const order: ("webgl" | "cpu")[] = ["webgl", "cpu"];
  let lastError: unknown = null;

  for (const backend of order) {
    try {
      const ok = await tfEngine.setBackend(backend);
      if (ok === false) continue;
      await tfEngine.ready?.();
      return;
    } catch (error) {
      lastError = error;
    }
  }

  // Even if backend selection failed, let face-api pick its default rather than
  // hard-failing here; model loading will surface a clearer error if truly stuck.
  console.warn("[face-recognition] backend selection failed:", lastError);
}

/**
 * Load the face-api.js models from `/models/face-recognition`.
 *
 * Safe to call repeatedly: the network work happens once and the resolved
 * promise is cached. Pass `onProgress` to drive a loading indicator.
 */
export async function loadFaceRecognitionModels(
  onProgress?: (label: string) => void,
): Promise<void> {
  if (modelsReady) return;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const faceapi = await getFaceApi();

    onProgress?.("Preparing the recognition engine…");
    await setBackend(faceapi);

    onProgress?.("Loading face detector…");
    await faceapi.nets.tinyFaceDetector.loadFromUri(FACE_RECOGNITION_MODEL_DIR);

    onProgress?.("Loading face landmarks…");
    await faceapi.nets.faceLandmark68Net.loadFromUri(FACE_RECOGNITION_MODEL_DIR);

    onProgress?.("Loading face recognition model…");
    await faceapi.nets.faceRecognitionNet.loadFromUri(FACE_RECOGNITION_MODEL_DIR);

    modelsReady = true;
  })();

  try {
    await loadPromise;
  } catch (error) {
    // Allow a later retry to start cleanly if loading failed.
    loadPromise = null;
    throw error;
  }
}

/**
 * Normalise a detection source into a type face-api's `toNetInput` accepts.
 *
 * face-api only recognises HTMLImageElement | HTMLCanvasElement |
 * HTMLVideoElement | tf.Tensor3D. `ImageBitmap` (produced by the blob
 * fast-path) is NOT accepted and makes `toNetInput` throw. Convert any
 * ImageBitmap to a canvas so detection works regardless of the caller.
 */
function toFaceApiInput(source: FaceDetectionSource): FaceDetectionSource {
  if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) {
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not acquire a 2D canvas context to normalise the frame.");
    }
    ctx.drawImage(source, 0, 0);
    return canvas;
  }
  return source;
}

/**
 * Detect the single most prominent face in `source` and return its 128-D
 * descriptor. Never throws: failures are returned as a typed outcome so callers
 * can show a friendly message.
 */
export async function detectFaceDescriptor(
  source: FaceDetectionSource,
  options?: { minScore?: number },
): Promise<FaceDetectionOutcome> {
  if (!modelsReady) {
    return {
      ok: false,
      reason: "NOT_LOADED",
      message: "The face recognition models are still loading. Please wait a moment.",
    };
  }

  const faceapi = await getFaceApi();
  const minScore = options?.minScore ?? 0.5;

  try {
    const detectorOptions = new faceapi.TinyFaceDetectorOptions({
      inputSize: 320,
      scoreThreshold: minScore,
    });

    // face-api's `toNetInput` only accepts HTMLImageElement | HTMLCanvasElement
    // | HTMLVideoElement | tf.Tensor3D — it does NOT accept ImageBitmap. The
    // blob fast-path decodes via createImageBitmap, so normalise any ImageBitmap
    // to a canvas (which face-api accepts) before detection.
    const input = toFaceApiInput(source) as unknown as Parameters<
      typeof faceapi.detectAllFaces
    >[0];

    const results = await faceapi
      .detectAllFaces(input, detectorOptions)
      // false → use the full 68-point landmark model we loaded (more accurate
      // alignment than the tiny variant, which improves descriptor quality).
      .withFaceLandmarks(false)
      .withFaceDescriptors();

    if (results.length === 0) {
      return {
        ok: false,
        reason: "NO_FACE",
        message: "No face was detected. Position your face inside the guide and try again.",
      };
    }

    if (results.length > 1) {
      return {
        ok: false,
        reason: "MULTIPLE_FACES",
        message: "More than one face was detected. Only one person should be in frame.",
      };
    }

    const best = results[0];
    const descriptor = Array.from(best.descriptor);

    if (descriptor.length !== FACE_DESCRIPTOR_DIMENSIONS) {
      return {
        ok: false,
        reason: "ENGINE_ERROR",
        message: "The recognition model produced an unexpected descriptor. Please try again.",
      };
    }

    const box = best.detection.box;

    return {
      ok: true,
      face: {
        descriptor,
        box: { x: box.x, y: box.y, width: box.width, height: box.height },
        score: best.detection.score,
      },
    };
  } catch (error) {
    console.error("[face-recognition] detection failed:", error);
    return {
      ok: false,
      reason: "ENGINE_ERROR",
      message: "Face recognition could not run. Please try again.",
    };
  }
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The captured image could not be decoded."));
    image.src = url;
  });
}

/**
 * Convenience wrapper: decode a captured JPEG Blob and return its descriptor.
 *
 * Used by the enrolment and attendance flows, which capture a still frame from
 * the camera before generating the descriptor.
 */
export async function detectFaceDescriptorFromBlob(
  blob: Blob,
  options?: { minScore?: number },
): Promise<FaceDetectionOutcome> {
  if (!modelsReady) {
    return {
      ok: false,
      reason: "NOT_LOADED",
      message: "The face recognition models are still loading. Please wait a moment.",
    };
  }

  // Prefer createImageBitmap (off-main-thread decode); fall back to <img>.
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      try {
        return await detectFaceDescriptor(bitmap, options);
      } finally {
        bitmap.close();
      }
    } catch (error) {
      console.warn("[face-recognition] createImageBitmap failed, falling back:", error);
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImageElement(url);
    return await detectFaceDescriptor(image, options);
  } finally {
    URL.revokeObjectURL(url);
  }
}