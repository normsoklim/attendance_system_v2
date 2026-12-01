// src/lib/face/liveness/challenge.ts
// Phase 4 — Server-side randomized challenge generation.
//
// Rules:
//   • The sequence is generated on the SERVER with a CSPRNG (never Math.random,
//     which is predictable and therefore replayable).
//   • The sequence is stored server-side and is the single source of truth.
//   • The client is never trusted to report which challenges it completed.

import crypto from "crypto";
import type { LivenessChallenge } from "./liveness-types";

/** The pool of challenges the server may ask for. */
export const AVAILABLE_CHALLENGES: LivenessChallenge[] = [
  "BLINK",
  "TURN_LEFT",
  "TURN_RIGHT",
];

/** How many challenges a session requires. */
export const CHALLENGES_PER_SESSION = 2;

/**
 * Cryptographically secure random integer in [0, maxExclusive).
 *
 * Rejection sampling avoids the modulo bias of `random % n`.
 */
function randomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new Error("randomInt requires a positive integer bound.");
  }

  const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const value = crypto.randomBytes(4).readUInt32BE(0);
    if (value < limit) return value % maxExclusive;
  }
}

/** Fisher–Yates shuffle using a CSPRNG. Returns a new array. */
export function shuffleChallenges(source: LivenessChallenge[]): LivenessChallenge[] {
  const challenges = [...source];

  for (let i = challenges.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [challenges[i], challenges[j]] = [challenges[j], challenges[i]];
  }

  return challenges;
}

/**
 * Generate the ordered challenge sequence for one liveness session.
 *
 * Two distinct challenges are chosen from the pool, so the employee is never
 * asked to repeat the same action twice in one session.
 */
export function generateChallenges(): LivenessChallenge[] {
  const shuffled = shuffleChallenges(AVAILABLE_CHALLENGES);
  return shuffled.slice(0, Math.min(CHALLENGES_PER_SESSION, shuffled.length));
}

/** True when `value` is a known challenge identifier. */
export function isLivenessChallenge(value: unknown): value is LivenessChallenge {
  return (
    typeof value === "string" &&
    (AVAILABLE_CHALLENGES as string[]).includes(value)
  );
}

/**
 * Guard against a tampered/legacy stored sequence: the persisted value must be
 * a non-empty array of known challenges. Anything else is treated as corrupt.
 */
export function parseStoredChallenges(raw: string): LivenessChallenge[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    if (!parsed.every(isLivenessChallenge)) return null;
    return parsed as LivenessChallenge[];
  } catch {
    return null;
  }
}