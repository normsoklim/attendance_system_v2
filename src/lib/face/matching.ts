// src/lib/face/matching.ts
// Phase 3/4 — Face descriptor comparison.
//
// Descriptors are compared with cosine similarity, which is the standard metric
// for face embeddings: it is scale-invariant and bounded to [-1, 1].
//
// The threshold below is a STARTING value for a 128-dimension embedding. It must
// be calibrated against the enrolled employee population (FAR/FRR trade-off)
// before production use.

/** Cosine similarity between two equal-length descriptors. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b)) return 0;
  if (a.length === 0 || a.length !== b.length) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];

    if (!Number.isFinite(left) || !Number.isFinite(right)) return 0;

    dot += left * right;
    normA += left * left;
    normB += right * right;
  }

  if (normA === 0 || normB === 0) return 0;

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Euclidean (L2) distance between two descriptors. */
export function euclideanDistance(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b)) return Number.POSITIVE_INFINITY;
  if (a.length === 0 || a.length !== b.length) return Number.POSITIVE_INFINITY;

  let sum = 0;

  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    if (!Number.isFinite(left) || !Number.isFinite(right)) return Number.POSITIVE_INFINITY;

    const diff = left - right;
    sum += diff * diff;
  }

  return Math.sqrt(sum);
}

/**
 * Tunable matching policy.
 *
 * `cosineThreshold` is calibrated for a 128-D embedding. Raise it to reduce false
 * accepts (at the cost of false rejects).
 */
export const FACE_MATCH_POLICY = {
  cosineThreshold: 0.62,
  /** Absolute minimum similarity; anything below is definitely not a match. */
  cosineFloor: 0.35,
} as const;

export type FaceMatchResult = {
  isMatch: boolean;
  /** Cosine similarity in [-1, 1]. */
  similarity: number;
  /** L2 distance, for diagnostics. */
  distance: number;
  /** True when the score sits in the ambiguous band and needs review. */
  ambiguous: boolean;
};

/**
 * Compare a freshly generated descriptor against a stored template.
 *
 * Returns a structured result rather than a boolean so the caller can log the
 * score and tune the threshold without guessing.
 */
export function compareFaceDescriptors(
  candidate: number[],
  stored: number[],
  policy: typeof FACE_MATCH_POLICY = FACE_MATCH_POLICY,
): FaceMatchResult {
  const similarity = cosineSimilarity(candidate, stored);
  const distance = euclideanDistance(candidate, stored);

  const isMatch = similarity >= policy.cosineThreshold;
  const ambiguous = !isMatch && similarity >= policy.cosineFloor;

  return { isMatch, similarity, distance, ambiguous };
}

/**
 * L2-normalise a descriptor (returns a new array).
 *
 * Normalising before storage makes cosine similarity equivalent to a dot product
 * and keeps stored templates comparable across captures.
 */
export function normaliseDescriptor(descriptor: number[]): number[] {
  const norm = Math.sqrt(descriptor.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(norm) || norm === 0) return [...descriptor];
  return descriptor.map((value) => value / norm);
}

/**
 * Convenience wrapper around {@link compareFaceDescriptors} for callers that
 * only need the accept/reject decision.
 *
 * Returns the decision together with the score and the threshold that was
 * applied, so a caller can log why a verification passed or failed. The
 * threshold comes from the shared, tunable {@link FACE_MATCH_POLICY}; it is a
 * starting point and must be calibrated against real users (FAR/FRR) before
 * production use.
 */
export function compareFaces(
  storedDescriptor: number[],
  currentDescriptor: number[],
) {
  const result = compareFaceDescriptors(currentDescriptor, storedDescriptor);

  return {
    matched: result.isMatch,
    similarity: result.similarity,
    threshold: FACE_MATCH_POLICY.cosineThreshold,
  };
}