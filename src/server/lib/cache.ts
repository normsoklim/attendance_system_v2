// src/server/lib/cache.ts
//
// Lightweight, dependency-free in-memory cache for server-side data.
//
// Every API route in this app is declared `export const dynamic = "force-dynamic"`,
// so each request re-runs its Prisma queries. For read-heavy, rarely-changing data
// (departments, permission metadata, ...) that is wasteful. This module provides a
// tiny TTL cache with tag-based invalidation so hot queries can be memoised for a
// short window and explicitly busted when the underlying rows change.
//
// Design notes:
//   * A single global instance is stored on `globalThis` (mirroring the Prisma
//     client pattern in `server/database/prisma.ts`) so the cache survives Next.js
//     hot-reloads in development and is shared across route modules in production.
//   * Entries expire lazily on read; a tag can be invalidated eagerly.
//   * `cached()` is the primary entry point: it returns a fresh value on a miss and
//     stores it, coalescing nothing (callers already run per-request).

export type CacheOptions = {
  /** Time-to-live in milliseconds. Defaults to 60_000 (60s). */
  ttl?: number;
  /** Tags used to invalidate groups of related entries. */
  tags?: string[];
};

type CacheEntry = {
  value: unknown;
  expiresAt: number;
  tags: string[];
};

const DEFAULT_TTL_MS = 60_000;

/** Internal store shape — kept private to this module. */
type CacheStore = Map<string, CacheEntry>;

const globalForCache = globalThis as unknown as {
  __serverCache?: CacheStore;
};

const store: CacheStore = globalForCache.__serverCache ?? new Map<string, CacheEntry>();
globalForCache.__serverCache = store;

/**
 * Read a cached value. Returns `undefined` on a miss or when the entry has
 * expired (the stale entry is evicted in that case). Expired entries are also
 * swept opportunistically so the store does not grow unbounded.
 */
export function cacheGet<T>(key: string): T | undefined {
  const now = Date.now();
  for (const [storeKey, storeEntry] of store) {
    if (storeEntry.expiresAt <= now) store.delete(storeKey);
  }
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= now) {
    store.delete(key);
    return undefined;
  }
  return entry.value as T;
}

/** Store a value under `key` with the given TTL and tags. */
export function cacheSet<T>(key: string, value: T, options: CacheOptions = {}): void {
  const ttl = options.ttl && options.ttl > 0 ? options.ttl : DEFAULT_TTL_MS;
  store.set(key, {
    value,
    expiresAt: Date.now() + ttl,
    tags: options.tags ?? [],
  });
}

/** Delete a single entry by key. */
export function cacheDelete(key: string): void {
  store.delete(key);
}

/**
 * Invalidate every entry that carries `tag`. Used to bust a family of cached
 * queries after a mutation (e.g. all entries tagged "departments").
 */
export function invalidateTag(tag: string): void {
  const now = Date.now();
  for (const [key, entry] of store) {
    if (entry.expiresAt <= now) {
      store.delete(key);
      continue;
    }
    if (entry.tags.includes(tag)) store.delete(key);
  }
}

/** Clear the entire cache. Useful for tests and administrative resets. */
export function cacheClear(): void {
  store.clear();
}

/**
 * Return the cached value for `key`, computing it with `loader` on a miss and
 * storing the result. This is the main helper routes should call.
 *
 * @example
 * const departments = await cached(
 *   "departments:list",
 *   { ttl: 60_000, tags: ["departments"] },
 *   () => prisma.department.findMany(...),
 * );
 */
export async function cached<T>(
  key: string,
  options: CacheOptions,
  loader: () => Promise<T>,
): Promise<T> {
  const hit = cacheGet<T>(key);
  if (hit !== undefined) return hit;

  const value = await loader();
  cacheSet(key, value, options);
  return value;
}