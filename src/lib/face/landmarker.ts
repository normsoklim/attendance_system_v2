// src/lib/face/landmarker.ts
// Phase 6 — MediaPipe FaceLandmarker factory (browser only).
//
// The FaceLandmarker provides the two signals the active-liveness checks need:
//   • 478 face landmarks (used to approximate head-turn direction), and
//   • blendshape scores (eyeBlinkLeft/Right, mouthSmileLeft/Right, …) used for
//     blink and smile detection.
//
// It is loaded lazily (dynamic import) so the heavy @mediapipe/tasks-vision
// runtime is never evaluated during server-side rendering, and it reuses the
// self-hosted WASM runtime in `public/wasm/` plus the model in
// `public/models/face_landmarker.task` — no third-party CDN is involved.
//
// This is an ACTIVE-LIVENESS signal only. Blendshape scores are model outputs,
// not proof of a real human, and can be fooled by a replay or deepfake. See
// `src/types/liveness.ts` for the security limitations.

import type { FaceLandmarker } from "@mediapipe/tasks-vision";

/** Self-hosted MediaPipe vision runtime (matches the FaceDetector setup). */
const MEDIAPIPE_WASM_BASE = "/wasm";

/** Self-hosted FaceLandmarker model (float16, ~3.6 MB). */
export const FACE_LANDMARKER_MODEL = "/models/face_landmarker.task";

// ── Benign log filter ─────────────────────────────────────────────────────────
//
// MediaPipe's bundled TensorFlow Lite / OpenGL runtime prints informational
// lines through the console every time it initialises. These are NOT errors:
//   • "Created TensorFlow Lite XNNPACK delegate for CPU" — reports that the GPU
//     delegate was unavailable and the CPU (XNNPACK) delegate is used instead.
//   • "Sets FaceBlendshapesGraph acceleration to xnnpack by default" — reports
//     the default CPU acceleration backend for the blendshapes graph.
//   • "OpenGL error checking is disabled" — reports a GL performance optimisation
//     (per-call error checks are turned off), not an actual GL error.
// They are noisy and easily misreported by error trackers, so we drop ONLY those
// specific informational lines. Every other console message (including all real
// warnings and errors) passes through untouched.

const BENIGN_MEDIAPIPE_LOG =
  /Created TensorFlow Lite\b.*\bdelegate\b|Sets FaceBlendshapesGraph acceleration to xnnpack by default|OpenGL error checking is disabled/i;

let logFilterInstalled = false;

/**
 * Install a narrow console filter that suppresses MediaPipe/TFLite's benign
 * "Created … delegate" INFO lines. Idempotent and safe to call multiple times.
 *
 * Only `console.log`, `console.info`, `console.warn` and `console.error` are
 * wrapped, and only messages matching the specific benign pattern are dropped.
 * (`console.error` matters because the Emscripten WASM runtime binds its stderr
 * writer to `console.error`, and TFLite prints this line to stderr.)
 */
export function installMediaPipeLogFilter(): void {
  if (logFilterInstalled) return;
  if (typeof console === "undefined" || typeof console.log !== "function") return;
  logFilterInstalled = true;

  const originalLog = console.log.bind(console);
  const originalInfo = console.info?.bind(console);
  const originalWarn = console.warn?.bind(console);
  const originalError = console.error?.bind(console);

  const isBenign = (args: unknown[]): boolean =>
    BENIGN_MEDIAPIPE_LOG.test(args.map((arg) => String(arg)).join(" "));

  console.log = (...args: unknown[]) => {
    if (isBenign(args)) return;
    originalLog(...args);
  };

  if (originalInfo) {
    console.info = (...args: unknown[]) => {
      if (isBenign(args)) return;
      originalInfo(...args);
    };
  }

  if (originalWarn) {
    console.warn = (...args: unknown[]) => {
      if (isBenign(args)) return;
      originalWarn(...args);
    };
  }

  if (originalError) {
    console.error = (...args: unknown[]) => {
      if (isBenign(args)) return;
      originalError(...args);
    };
  }
}

// Install the filter as early as possible on the client. This module is imported
// at page load (before any camera/MediaPipe code runs), so the WASM runtime binds
// its stdout/stderr writers to the filtered console methods. Guarded so it never
// runs during server-side rendering.
if (typeof window !== "undefined") {
  installMediaPipeLogFilter();
}

/**
 * Create a FaceLandmarker configured for video-mode inference with blendshape
 * output enabled.
 *
 * Prefers the GPU delegate and transparently falls back to CPU when the GPU is
 * unavailable (e.g. older Android devices or restricted browsers).
 */
export async function createFaceLandmarker(): Promise<FaceLandmarker> {
  // Silence the benign TFLite "Created … delegate" INFO lines before any
  // MediaPipe runtime is loaded.
  installMediaPipeLogFilter();

  // Load the self-hosted MediaPipe vision bundle from src/ so Turbopack does not
  // split it into a failing async client chunk (ChunkLoadError on vision_bundle.mjs).
  const { FaceLandmarker: FaceLandmarkerCtor, FilesetResolver } = await import("./mediapipe/vision_bundle.mjs");

  const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_BASE);

  const options = {
    baseOptions: {
      modelAssetPath: FACE_LANDMARKER_MODEL,
    },
    runningMode: "VIDEO" as const,
    numFaces: 1,
    minFaceDetectionConfidence: 0.6,
    minFacePresenceConfidence: 0.6,
    minTrackingConfidence: 0.6,
    // Required for blink/smile detection.
    outputFaceBlendshapes: true,
  };

  try {
    return await FaceLandmarkerCtor.createFromOptions(vision, {
      ...options,
      baseOptions: {
        ...options.baseOptions,
        delegate: "GPU",
      },
    });
  } catch (gpuError) {
    console.warn(
      "[face/landmarker] GPU delegate unavailable, falling back to CPU:",
      gpuError,
    );

    return FaceLandmarkerCtor.createFromOptions(vision, {
      ...options,
      baseOptions: {
        ...options.baseOptions,
        delegate: "CPU",
      },
    });
  }
}

/** Safely close a FaceLandmarker, ignoring double-close errors. */
export function closeFaceLandmarker(landmarker: FaceLandmarker | null): void {
  if (!landmarker) return;
  try {
    landmarker.close();
  } catch {
    // Ignore double-close errors from MediaPipe.
  }
}