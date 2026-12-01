// src/lib/face/liveness/liveness-session.service.ts
// Phase 4 — Server-side liveness session lifecycle.
//
// Responsibilities:
//   • Create a session bound to the authenticated employee.
//   • Store the challenge sequence and progress on the server.
//   • Validate timestamped evidence against the CURRENT challenge only.
//   • Advance the session, expire it, or fail it.
//   • Consume a passed session exactly once (atomic, replay-safe).
//
// The browser is never told which challenges remain, and can never submit a
// "completed challenges" list.

import crypto from "crypto";
import { FaceLivenessSessionStatus, Prisma } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { generateChallenges, parseStoredChallenges } from "./challenge";
import { analyseChallengeEvidence, analysePassiveLiveness } from "./landmark-analysis";
import {
  LIVENESS_THRESHOLDS,
  type LivenessChallenge,
  type LivenessChallengeEvidence,
  type LivenessRejection,
  type LivenessSession,
  type LivenessSessionStatus as LivenessSessionStatusType,
  type LivenessSubmitResult,
} from "./liveness-types";

/** How long a liveness session stays valid. Short by design. */
export const LIVENESS_SESSION_TTL_SECONDS = 30;

/** How many rejected submissions before the session is failed. */
export const MAX_LIVENESS_ATTEMPTS = 5;

/** Map the Prisma enum to the shared string union. */
function toSharedStatus(status: FaceLivenessSessionStatus): LivenessSessionStatusType {
  switch (status) {
    case FaceLivenessSessionStatus.PENDING:
      return "PENDING";
    case FaceLivenessSessionStatus.IN_PROGRESS:
      return "IN_PROGRESS";
    case FaceLivenessSessionStatus.PASSED:
      return "PASSED";
    case FaceLivenessSessionStatus.FAILED:
      return "FAILED";
    case FaceLivenessSessionStatus.EXPIRED:
    default:
      return "EXPIRED";
  }
}

function failure(code: LivenessRejection, message: string) {
  return { success: false as const, code, message };
}

/** Shape of the stored per-challenge results array. */
type StoredChallengeResult = {
  challenge: LivenessChallenge;
  framesAnalyzed: number;
  detail: string;
  verifiedAt: string;
};

function parseResults(raw: Prisma.JsonValue | null): StoredChallengeResult[] {
  if (!Array.isArray(raw)) return [];

  return raw
    .filter((entry) => typeof entry === "object" && entry !== null)
    .map((entry) => {
      const record = entry as Record<string, unknown>;
      return {
        challenge: record.challenge as LivenessChallenge,
        framesAnalyzed: Number(record.framesAnalyzed ?? 0),
        detail: String(record.detail ?? ""),
        verifiedAt: String(record.verifiedAt ?? ""),
      };
    });
}

/**
 * Create a new liveness session for an authenticated employee.
 *
 * The session identifier is a 256-bit random value; only its SHA-256 hash is
 * stored, so a database leak does not yield usable session identifiers.
 */
export async function createLivenessSession(userId: string): Promise<{
  sessionId: string;
  challenges: LivenessChallenge[];
  expiresAt: number;
  expiresIn: number;
}> {
  const challenges = generateChallenges();
  const sessionId = crypto.randomBytes(32).toString("base64url");
  const sessionHash = crypto.createHash("sha256").update(sessionId).digest("hex");
  const expiresAt = new Date(Date.now() + LIVENESS_SESSION_TTL_SECONDS * 1000);

  // Expire any previous open sessions for this employee: only one at a time.
  await prisma.faceLivenessSession.updateMany({
    where: {
      userId,
      status: { in: [FaceLivenessSessionStatus.PENDING, FaceLivenessSessionStatus.IN_PROGRESS] },
    },
    data: { status: FaceLivenessSessionStatus.EXPIRED },
  });

  await prisma.faceLivenessSession.create({
    data: {
      userId,
      sessionId: sessionHash,
      challenges: JSON.stringify(challenges),
      currentChallengeIndex: 0,
      status: FaceLivenessSessionStatus.PENDING,
      expiresAt,
    },
  });

  return {
    sessionId,
    challenges,
    expiresAt: expiresAt.getTime(),
    expiresIn: LIVENESS_SESSION_TTL_SECONDS,
  };
}

/** Look up a session by its raw identifier, hashing before the query. */
async function findSession(sessionId: string, userId: string) {
  if (typeof sessionId !== "string" || sessionId.length < 20 || sessionId.length > 200) {
    return null;
  }

  const sessionHash = crypto.createHash("sha256").update(sessionId).digest("hex");

  return prisma.faceLivenessSession.findFirst({
    where: { sessionId: sessionHash, userId },
  });
}

/** Public snapshot for the browser. Never includes per-challenge results. */
function toPublicSession(
  session: {
    sessionId: string;
    challenges: string;
    currentChallengeIndex: number;
    status: FaceLivenessSessionStatus;
    expiresAt: Date;
  },
  rawSessionId: string,
): LivenessSession {
  const challenges = parseStoredChallenges(session.challenges) ?? [];

  return {
    sessionId: rawSessionId,
    challenges,
    currentChallengeIndex: session.currentChallengeIndex,
    status: toSharedStatus(session.status),
    expiresAt: session.expiresAt.getTime(),
  };
}

/**
 * Submit landmark evidence for the current challenge.
 *
 * Order of checks (all server-side):
 *   1. Session exists, belongs to the caller, and is not consumed.
 *   2. Session has not expired.
 *   3. Attempt budget not exhausted.
 *   4. Submitted challenge matches the server's current challenge.
 *   5. Passive (static-image) heuristics pass.
 *   6. Landmark movement analysis passes.
 *
 * On success the session index advances atomically; on the final challenge the
 * session becomes PASSED but is NOT consumed — consumption happens in the
 * verify step, after recognition succeeds.
 */
export async function submitLivenessEvidence(params: {
  userId: string;
  sessionId: string;
  evidence: LivenessChallengeEvidence;
}): Promise<LivenessSubmitResult> {
  const { userId, sessionId, evidence } = params;

  const session = await findSession(sessionId, userId);
  if (!session) {
    return failure("SESSION_NOT_FOUND", "This liveness session was not found. Start again.");
  }

  if (session.consumedAt) {
    return failure("SESSION_ALREADY_CONSUMED", "This liveness session has already been used.");
  }

  const now = new Date();

  if (session.status === FaceLivenessSessionStatus.EXPIRED || session.expiresAt < now) {
    await prisma.faceLivenessSession.updateMany({
      where: { id: session.id, status: { not: FaceLivenessSessionStatus.PASSED } },
      data: { status: FaceLivenessSessionStatus.EXPIRED },
    });
    return failure("SESSION_EXPIRED", "This liveness session expired. Start a new one.");
  }

  if (session.status === FaceLivenessSessionStatus.PASSED) {
    return failure("SESSION_NOT_IN_PROGRESS", "All challenges are already complete.");
  }

  if (session.status === FaceLivenessSessionStatus.FAILED) {
    return failure("SESSION_NOT_IN_PROGRESS", "This liveness session failed. Start a new one.");
  }

  if (session.failedAttempts >= MAX_LIVENESS_ATTEMPTS) {
    return failure("TOO_MANY_ATTEMPTS", "Too many failed attempts. Start a new session.");
  }

  const challenges = parseStoredChallenges(session.challenges);
  if (!challenges) {
    return failure("INTERNAL_ERROR", "This liveness session is invalid. Start a new one.");
  }

  const currentChallenge = challenges[session.currentChallengeIndex];
  if (!currentChallenge) {
    return failure("SESSION_NOT_IN_PROGRESS", "This liveness session has no pending challenge.");
  }

  if (!evidence || evidence.challenge !== currentChallenge) {
    return failure(
      "WRONG_CHALLENGE",
      `The server requires "${currentChallenge}" right now, not "${evidence?.challenge ?? "unknown"}".`,
    );
  }

  const frames = Array.isArray(evidence.frames) ? evidence.frames : [];
  const passive = analysePassiveLiveness(frames);
  if (!passive.ok) {
    return failure("MOVEMENT_NOT_DETECTED", passive.reason ?? "The captured frames look static.");
  }

  // The challenge issue time is derived from server state, never from the client.
  const challengeIssuedAt = session.updatedAt.getTime();

  const analysis = analyseChallengeEvidence({
    challenge: currentChallenge,
    evidence,
    challengeIssuedAt,
    now: now.getTime(),
  });

  if (analysis.ok === false) {
    const failedAttempts = session.failedAttempts + 1;
    const shouldFail = failedAttempts >= MAX_LIVENESS_ATTEMPTS;

    await prisma.faceLivenessSession.updateMany({
      where: { id: session.id },
      data: {
        failedAttempts,
        status: shouldFail ? FaceLivenessSessionStatus.FAILED : FaceLivenessSessionStatus.IN_PROGRESS,
      },
    });

    return failure(
      analysis.code as LivenessRejection,
      shouldFail
        ? `${analysis.message} Too many failed attempts — please start again.`
        : analysis.message,
    );
  }

  const nextIndex = session.currentChallengeIndex + 1;
  const completed = challenges.slice(0, nextIndex);
  const passed = nextIndex >= challenges.length;

  const results = [
    ...parseResults(session.results),
    {
      challenge: currentChallenge,
      framesAnalyzed: analysis.framesAnalyzed,
      detail: analysis.detail,
      verifiedAt: now.toISOString(),
    },
  ];

  // Conditional update: guards against two concurrent submissions both advancing.
  const updated = await prisma.faceLivenessSession.updateMany({
    where: {
      id: session.id,
      currentChallengeIndex: session.currentChallengeIndex,
      status: { in: [FaceLivenessSessionStatus.PENDING, FaceLivenessSessionStatus.IN_PROGRESS] },
    },
    data: {
      currentChallengeIndex: nextIndex,
      results,
      failedAttempts: 0,
      status: passed
        ? FaceLivenessSessionStatus.PASSED
        : FaceLivenessSessionStatus.IN_PROGRESS,
      passedAt: passed ? now : null,
    },
  });

  if (updated.count === 0) {
    return failure("SESSION_NOT_IN_PROGRESS", "The session changed while you were submitting. Try again.");
  }

  return {
    success: true,
    data: {
      passed,
      status: passed ? "PASSED" : "IN_PROGRESS",
      currentChallengeIndex: nextIndex,
      nextChallenge: passed ? null : challenges[nextIndex] ?? null,
      completed,
    },
  };
}

/**
 * Atomically consume a PASSED session.
 *
 * Returns true only for the single request that flips `consumedAt` from null.
 * Two simultaneous verify requests can never both succeed.
 */
export async function consumeLivenessSession(
  userId: string,
  sessionId: string,
): Promise<boolean> {
  const session = await findSession(sessionId, userId);
  if (!session) return false;

  const result = await prisma.faceLivenessSession.updateMany({
    where: {
      id: session.id,
      userId,
      consumedAt: null,
      status: FaceLivenessSessionStatus.PASSED,
    },
    data: { consumedAt: new Date() },
  });

  return result.count === 1;
}

/**
 * Read a session without consuming it, for the verify step.
 *
 * Returns the parsed challenge list plus the raw record, or null when the
 * session is missing, expired, not passed, or already consumed.
 */
export async function getConsumableLivenessSession(userId: string, sessionId: string) {
  const session = await findSession(sessionId, userId);
  if (!session) return null;
  if (session.consumedAt) return null;
  if (session.status !== FaceLivenessSessionStatus.PASSED) return null;
  if (session.expiresAt < new Date()) return null;

  const challenges = parseStoredChallenges(session.challenges);
  if (!challenges) return null;

  return {
    id: session.id,
    challenges,
    results: parseResults(session.results),
    expiresAt: session.expiresAt,
  };
}

/** Mark a session as expired (used when the browser reports a camera failure). */
export async function expireLivenessSession(userId: string, sessionId: string): Promise<void> {
  await prisma.faceLivenessSession.updateMany({
    where: {
      sessionId: crypto.createHash("sha256").update(sessionId).digest("hex"),
      userId,
      consumedAt: null,
    },
    data: { status: FaceLivenessSessionStatus.EXPIRED },
  });
}

/** Housekeeping: expire stale sessions. Safe to call on a schedule. */
export async function expireStaleLivenessSessions(): Promise<number> {
  const result = await prisma.faceLivenessSession.updateMany({
    where: {
      expiresAt: { lt: new Date() },
      status: { in: [FaceLivenessSessionStatus.PENDING, FaceLivenessSessionStatus.IN_PROGRESS] },
    },
    data: { status: FaceLivenessSessionStatus.EXPIRED },
  });
  return result.count;
}

/**
 * Convenience wrapper used by the verify route: returns the shared session
 * shape plus the raw id, or null when the session cannot be used.
 */
export async function requirePassedLivenessSession(userId: string, sessionId: string) {
  const session = await findSession(sessionId, userId);
  if (!session) return null;

  return {
    consumable: await getConsumableLivenessSession(userId, sessionId),
    publicSession: toPublicSession(session, sessionId),
  };
}

/** Re-exported so callers do not need to import the thresholds separately. */
export { LIVENESS_THRESHOLDS };