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