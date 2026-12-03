// src/server/modules/auth/nameMatch.ts
import "server-only";
import { prisma } from "@/server/database/prisma";

/**
 * Name-order-insensitive user matching.
 *
 * Users can sign in with different providers (Telegram, Google) that report
 * their name in different orders — e.g. Telegram may send "Lim Saifudine"
 * while Google sends "Saifudine Lim". Those refer to the same person, so the
 * login callbacks must treat them as the same account instead of creating a
 * duplicate.
 *
 * The strategy is to reduce a name to a canonical key: lower-cased, stripped of
 * punctuation/diacritics, split into tokens, and sorted alphabetically. Two
 * names with the same tokens in any order produce the same key
 * ("Lim Saifudine" and "Saifudine Lim" both become "lim saifudine").
 */

/** Lower-case, normalise unicode, strip punctuation and collapse whitespace. */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Canonical, order-independent key for a name.
 *
 * Returns an empty string when the name has no usable tokens, so callers can
 * skip matching for blank / punctuation-only names.
 */
export function nameKey(name: string | null | undefined): string {
  if (!name) return "";
  return normalizeName(name).split(" ").filter(Boolean).sort().join(" ");
}

/** The subset of a Prisma user record the matcher needs. */
type MatchableUser = {
  id: string;
  name: string;
  profile: { name?: string | null } | null;
};

/** True when the user's stored name(s) match `key` regardless of token order. */
function userMatchesKey(user: MatchableUser, key: string): boolean {
  if (nameKey(user.name) === key) return true;
  if (user.profile && nameKey(user.profile.name) === key) return true;
  return false;
}

/**
 * Find an existing user whose name matches `fullName` regardless of word order.
 *
 * To avoid loading the whole table, we pre-filter with a `contains` query on the
 * name's tokens (case-insensitive) and then confirm an exact canonical-key match
 * in memory. Returns `null` when nothing matches.
 *
 * @param fullName  The name reported by the auth provider.
 * @param excludeId Optional user id to ignore (e.g. an already-resolved account).
 */
export async function findUserByNameOrderInsensitive(
  fullName: string | null | undefined,
  excludeId?: string,
): Promise<MatchableUser | null> {
  const key = nameKey(fullName);
  if (!key) return null;

  // Use the longer tokens for the pre-filter so the candidate set stays small.
  const tokens = key.split(" ").filter((token) => token.length > 1);
  if (tokens.length === 0) return null;

  const candidates = await prisma.user.findMany({
    where: {
      ...(excludeId ? { id: { not: excludeId } } : {}),
      OR: tokens.map((token) => ({
        name: { contains: token, mode: "insensitive" as const },
      })),
    },
    select: { id: true, name: true, profile: { select: { name: true } } },
  });

  return candidates.find((user) => userMatchesKey(user, key)) ?? null;
}