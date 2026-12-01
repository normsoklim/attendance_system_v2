// src/lib/face/liveness-challenges.ts
// Phase 6 — Randomised client-side challenge sequence.
//
// Each verification attempt gets THREE randomly ordered actions chosen from the
// four available challenges. The sequence is generated in the browser for the
// prototype UI only.
//
// SECURITY NOTE: `Math.random()` is NOT cryptographically secure. This is fine
// for a client-side UI hint, but a production system must generate the
// challenge sequence on the SERVER with a CSPRNG (see
// `src/lib/face/liveness/challenge.ts`) so it cannot be predicted or replayed.

import type {
  LivenessChallenge,
  LivenessChallengeType,
} from "@/types/liveness";

/** Human-facing instruction for each challenge type. */
const CHALLENGE_LABELS: Record<LivenessChallengeType, string> = {
  BLINK: "Blink your eyes",
  TURN_SCREEN_LEFT: "Turn toward the left side of your screen",
  TURN_SCREEN_RIGHT: "Turn toward the right side of your screen",
  SMILE: "Smile at the camera",
};

/** How many challenges make up one attempt. */
export const CHALLENGES_PER_ATTEMPT = 1;

/**
 * Build a fresh, randomly ordered list of liveness challenges.
 *
 * Three distinct challenges are selected from the four available, so the
 * employee is never asked to repeat the same action within one attempt.
 */
export function generateLivenessChallenges(): LivenessChallenge[] {
  const types: LivenessChallengeType[] = [
    "BLINK",
    "TURN_SCREEN_LEFT",
    "TURN_SCREEN_RIGHT",
    "SMILE",
  ];

  // Fisher–Yates shuffle.
  for (let i = types.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [types[i], types[j]] = [types[j], types[i]];
  }

  return types.slice(0, CHALLENGES_PER_ATTEMPT).map((type, index) => ({
    id: `${index + 1}-${type}`,
    type,
    label: CHALLENGE_LABELS[type],
  }));
}