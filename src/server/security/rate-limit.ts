// src/server/security/rate-limit.ts
//
// Lightweight in-memory sliding-window rate limiter for authentication and
// other sensitive endpoints. Purely process-local: it protects a single server
// instance well; on serverless (e.g. Vercel) each instance keeps its own window,
// so for a hard guarantee back this with a shared store (Upstash/Redis) later.
import "server-only";

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

// Periodically drop expired buckets so the map cannot grow unbounded.
let lastSweep = Date.now();
function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export type RateLimitResult =
  | { status: "ok" }
  | { status: "denied"; retryAfterSeconds: number };

/**
 * Consume one attempt for `key`. Returns `{ ok: false }` once the limit is
 * exceeded within the window.
 *
 * @param key       Unique bucket key (e.g. `login:<ip>`).
 * @param limit     Max attempts allowed per window.
 * @param windowMs  Window length in milliseconds.
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  sweep(now);

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { status: "ok" };
  }

  if (existing.count >= limit) {
    return {
      status: "denied",
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { status: "ok" };
}

/** Clear a key (e.g. after a successful login). */
export function resetRateLimit(key: string): void {
  buckets.delete(key);
}

/** Best-effort client IP from proxy headers. */
export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return headers.get("x-real-ip") || "unknown";
}

// ── Endpoint presets (suggested starting limits; tune to real traffic) ────────
// Each preset is [maxAttempts, windowMs].
export const RATE_LIMIT_PRESETS = {
  login: [10, 15 * 60 * 1000], // 10 / 15 min (brute-force protection, no hard lockout)
  passwordReset: [5, 15 * 60 * 1000], // 5 / 15 min (forgot + reset)
  verify: [10, 15 * 60 * 1000], // 10 / 15 min (OTP verification / resend)
  oauth: [20, 60 * 1000], // 20 / min (Google + Telegram start/callback)
  face: [20, 60 * 1000], // 20 / min (face recognition attempts)
  attendance: [60, 60 * 1000], // 60 / min (attendance scanning)
  reportExport: [10, 60 * 1000], // 10 / min (expensive report exports)
  general: [120, 60 * 1000], // 120 / min (general API)
} as const satisfies Record<string, readonly [number, number]>;

export type RateLimitPreset = keyof typeof RATE_LIMIT_PRESETS;

// ── Optional distributed backend (e.g. Redis/Upstash) ─────────────────────────
// On serverless (Vercel) the in-memory map is per-instance. Register a shared
// store so limits are enforced across all instances. The store must atomically
// increment and return the current count + reset timestamp.
export type DistributedRateLimitStore = {
  increment(key: string, windowMs: number): Promise<{ count: number; resetAt: number }>;
};

let distributedStore: DistributedRateLimitStore | null = null;

export function configureRateLimitStore(store: DistributedRateLimitStore | null): void {
  distributedStore = store;
}

/**
 * Async rate limit that uses the configured distributed store when present,
 * otherwise falls back to the in-memory limiter. Prefer this in route handlers.
 */
export async function rateLimitAsync(
  key: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  if (!distributedStore) return rateLimit(key, limit, windowMs);

  const now = Date.now();
  const { count, resetAt } = await distributedStore.increment(key, windowMs);
  if (count > limit) {
    return {
      status: "denied",
      retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)),
    };
  }
  return { status: "ok" };
}

/**
 * Validate the request body size against a maximum (bytes) using the
 * Content-Length header. Returns true when within the limit (or unknown).
 */
export function isWithinSizeLimit(headers: Headers, maxBytes: number): boolean {
  const raw = headers.get("content-length");
  if (!raw) return true; // Unknown size — the body parser will still cap it.
  const length = Number(raw);
  if (!Number.isFinite(length) || length < 0) return true;
  return length <= maxBytes;
}