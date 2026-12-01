// src/types/liveness.ts
// Client-side active-liveness challenge contract (Phase 6).
//
// These types describe the *prototype* active-liveness flow that runs in the
// browser alongside the face camera: the employee is shown a short, randomly
// ordered list of actions (blink, turn, smile) and must perform them before the
// face-verification step is allowed to run.
//
// IMPORTANT — scope and security:
//   • This is the simple, client-side challenge model used by the camera UI.
//     It is intentionally separate from the server-authoritative liveness
//     session model in `src/lib/face/liveness/liveness-types.ts`.
//   • A client-side "liveness passed" flag is NOT proof of a live person. It can
//     be bypassed by calling the API directly. Production anti-spoofing must be
//     enforced server-side with a validated presentation-attack-detection (PAD)
//     model and a single-use, short-lived challenge session.

/** The individual liveness actions the browser may ask the employee to perform. */
export type LivenessChallengeType =
  | "BLINK"
  | "TURN_SCREEN_LEFT"
  | "TURN_SCREEN_RIGHT"
  | "SMILE";

/** One concrete challenge instance shown to the employee. */
export type LivenessChallenge = {
  id: string;
  type: LivenessChallengeType;
  /** Human-facing instruction, e.g. "Blink your eyes". */
  label: string;
};

/** Coarse lifecycle of the client-side liveness attempt (for UI state). */
export type LivenessStatus =
  | "WAITING"
  | "DETECTING"
  | "CHALLENGE"
  | "SUCCESS"
  | "FAILED";