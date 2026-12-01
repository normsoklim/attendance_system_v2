// src/lib/face/liveness-controller.ts
// Phase 6 — Ordered challenge controller.
//
// The controller guarantees the employee performs the challenges IN ORDER and
// that each action is actually performed (not merely held):
//   • Most actions require N consecutive successful frames.
//   • BLINK requires a full open → closed → open sequence, so an employee who is
//     already smiling/closed-eyed cannot auto-pass a challenge the moment it is
//     shown.
//
// It is fed one FaceLandmarker result per animation frame via `processFrame`
// and returns the current progress. It holds no React state — the camera
// component mirrors `currentIndex` / `completed` into React state for the UI.

import type {
  LivenessChallenge,
  LivenessChallengeType,
} from "@/types/liveness";

import { checkLivenessAction } from "./liveness-detector";

type Blendshape = {
  categoryName: string;
  score: number;
};

type FaceResult = {
  faceLandmarks: { x: number; y: number; z?: number }[][];
  faceBlendshapes?: {
    categories: Blendshape[];
  }[];
};

export type LivenessProgress = {
  /** True once every challenge has been satisfied. */
  completed: boolean;
  /** Index of the challenge now being attempted (=== length when complete). */
  currentIndex: number;
  /** The current challenge, or null when the attempt is complete. */
  challenge: LivenessChallenge | null;
};

export type LivenessController = {
  processFrame: (result: FaceResult) => LivenessProgress;
  getCurrentChallenge: () => LivenessChallenge | null;
};

/** Blendshape scores used for the blink open/closed/open sequence. */
const BLINK_CLOSED_THRESHOLD = 0.65;
const BLINK_OPEN_THRESHOLD = 0.25;

/**
 * Create a controller for the given ordered challenge list.
 *
 * `requiredFrames` is how many consecutive successful frames a non-blink action
 * must produce before it advances (default 1, ~0.07s at 15 fps).
 */
export function createLivenessController(
  challenges: LivenessChallenge[],
  requiredFrames = 1,
): LivenessController {
  let currentIndex = 0;
  let completedFrames = 0;

  // Blink requires an open → closed → open sequence.
  let blinkWasOpen = false;
  let blinkWasClosed = false;

  function resetActionState() {
    completedFrames = 0;
    blinkWasOpen = false;
    blinkWasClosed = false;
  }

  function getCurrentChallenge(): LivenessChallenge | null {
    return challenges[currentIndex] ?? null;
  }

  function processFrame(result: FaceResult): LivenessProgress {
    const challenge = getCurrentChallenge();

    if (!challenge) {
      return { completed: true, currentIndex, challenge: null };
    }

    if (challenge.type === "BLINK") {
      const categories = result.faceBlendshapes?.[0]?.categories ?? [];

      const left =
        categories.find((item) => item.categoryName === "eyeBlinkLeft")?.score ?? 0;
      const right =
        categories.find((item) => item.categoryName === "eyeBlinkRight")?.score ?? 0;

      const closed = left > BLINK_CLOSED_THRESHOLD && right > BLINK_CLOSED_THRESHOLD;
      const open = left < BLINK_OPEN_THRESHOLD && right < BLINK_OPEN_THRESHOLD;

      if (open && !blinkWasClosed) {
        blinkWasOpen = true;
      }

      if (closed && blinkWasOpen) {
        blinkWasClosed = true;
      }

      if (open && blinkWasClosed) {
        completedFrames++;
      } else if (!open) {
        // A partial (half-closed) frame breaks the sequence.
        completedFrames = 0;
      }
    } else {
      if (checkLivenessAction(result, challenge.type)) {
        completedFrames++;
      } else {
        completedFrames = 0;
      }
    }

    if (completedFrames >= requiredFrames) {
      currentIndex++;
      resetActionState();
    }

    return {
      completed: currentIndex >= challenges.length,
      currentIndex,
      challenge: getCurrentChallenge(),
    };
  }

  return {
    processFrame,
    getCurrentChallenge,
  };
}

/** Re-exported for callers that only need the challenge type. */
export type { LivenessChallengeType };