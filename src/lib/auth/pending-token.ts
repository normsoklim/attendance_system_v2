import "server-only";

import { SignJWT, jwtVerify } from "jose";

/**
 * Short-lived, single-use pending-authentication tokens for face login.
 *
 * Face login happens in two steps:
 *   1. `/api/v1/auth/face/identify` recognizes the employee and issues a pending
 *      token (this module). No session is created yet.
 *   2. `/api/v1/auth/face/complete` consumes that token, records attendance if the
 *      employee chose to, and only then creates the real session.
 *
 * The token is a JWT signed with the same secret as the session cookie, but it
 * is deliberately separate from the session:
 *   - It expires quickly (5 minutes) so a scanned face cannot be replayed later.
 *   - It is single-use: the `jti` is recorded in an in-memory set when redeemed
 *     so the same token cannot complete login twice.
 *
 * SECURITY NOTE: The single-use store is in-memory and per-process. It resets on
 * restart and is not shared across multiple server instances. For a multi-instance
 * production deployment, move the consumed-`jti` check to a shared store (e.g.
 * Redis) and keep the short expiry.
 */

const PENDING_TTL_SECONDS = 5 * 60;

const secret = process.env.SESSION_SECRET;

if (!secret || secret.length < 32) {
  throw new Error("SESSION_SECRET must contain at least 32 characters");
}

const secretKey = new TextEncoder().encode(secret);

export type PendingFacePayload = {
  userId: string;
  descriptor?: number[];
};

/**
 * Tracks redeemed token ids so each pending token can be used at most once.
 * Bounded by the short token TTL in practice; entries are removed on redemption.
 *
 * The store is kept on `globalThis` rather than a module-level `const` because
 * Next.js compiles each route handler into its own module registry in dev. A
 * module-local store would be duplicated per route, so a token redeemed by the
 * `complete` route would not be recognised as redeemed by another copy, and the
 * descriptor stored by the `identify` route would be invisible to `complete`.
 * A single process-wide store keeps both steps consistent.
 */
type PendingFaceStore = {
  redeemedIds: Set<string>;
  pendingDescriptors: Map<string, number[]>;
};

const globalStore = globalThis as typeof globalThis & {
  __pendingFaceStore?: PendingFaceStore;
};

const store: PendingFaceStore =
  globalStore.__pendingFaceStore ??
  (globalStore.__pendingFaceStore = {
    redeemedIds: new Set<string>(),
    pendingDescriptors: new Map<string, number[]>(),
  });

/**
 * Issues a pending face-login token for the identified employee.
 * Optionally stores the face descriptor so the complete step can record
 * attendance without requiring the client to re-send it.
 */
export async function createPendingFaceToken(
  payload: PendingFacePayload,
): Promise<string> {
  const token = await new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${PENDING_TTL_SECONDS}s`)
    .sign(secretKey);

  if (payload.descriptor) {
    store.pendingDescriptors.set(token, payload.descriptor);
  }

  return token;
}

export type PendingFaceResult = {
  userId: string;
  descriptor: number[] | null;
};

/** A 128-D face descriptor is embedded in the token so it survives across instances. */
const FACE_DESCRIPTOR_DIMENSIONS = 128;

/** Validate an unknown value as a usable face descriptor, or return `null`. */
function parseDescriptor(value: unknown): number[] | null {
  if (
    Array.isArray(value) &&
    value.length === FACE_DESCRIPTOR_DIMENSIONS &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  ) {
    return value as number[];
  }

  return null;
}

/**
 * Verifies and redeems a pending face-login token.
 *
 * Returns the embedded payload plus the face descriptor (if any) when the token
 * is valid, unexpired and not yet redeemed. The token is marked redeemed before
 * returning, so a second call with the same token fails. Returns `null` for any
 * invalid, expired or reused token.
 *
 * The descriptor is read from the signed JWT payload first. This is the reliable
 * source because the token is self-contained and works across multiple server
 * instances / serverless lambdas. The in-memory `pendingDescriptors` map is only
 * used as a best-effort fallback for tokens issued by the same process.
 */
export async function redeemPendingFaceToken(
  token: string,
): Promise<PendingFaceResult | null> {
  let userId: unknown;
  let embeddedDescriptor: number[] | null = null;

  try {
    const { payload } = await jwtVerify(token, secretKey, {
      algorithms: ["HS256"],
    });

    userId = payload.userId;
    embeddedDescriptor = parseDescriptor(payload.descriptor);

    // `jti` is set by the JWT layer only if provided; we rely on the whole
    // signed token string as the single-use key instead, which is always unique.
  } catch {
    return null;
  }

  if (typeof userId !== "string") {
    return null;
  }

  if (store.redeemedIds.has(token)) {
    return null;
  }

  store.redeemedIds.add(token);

  // Prefer the descriptor carried inside the signed token; fall back to the
  // in-memory store only when the token predates embedding (same-process only).
  const descriptor =
    embeddedDescriptor ?? store.pendingDescriptors.get(token) ?? null;
  store.pendingDescriptors.delete(token);

  return { userId, descriptor };
}
