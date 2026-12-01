import "server-only";

import { prisma } from "@/server/database/prisma";
import { decryptFaceTemplate } from "@/lib/face/template-crypto";
import { compareFaceDescriptors } from "@/lib/face/matching";

/**
 * 1:N face identification (face login).
 *
 * Phase 5 verification is 1:1 — it compares a captured descriptor against the
 * already-authenticated employee's own template. Face login has no session yet,
 * so it must instead search every enrolled employee's template and decide who
 * the person is (1:N matching).
 *
 * This module loads all enrolled templates, decrypts each one, compares it with
 * the presented descriptor using the same cosine-similarity matcher as
 * verification, and returns the single best match above the threshold.
 *
 * SECURITY NOTE: Like the rest of this prototype, the descriptor is generated in
 * the browser and trusted by the server. It does not prove the descriptor came
 * from a real camera or a live person. Production face login requires
 * server-side inference and presentation-attack detection.
 */

export type IdentifyMatch = {
  userId: string;
  fullName: string;
  email: string;
  similarity: number;
};

/**
 * Identifies one employee from a 128-number descriptor by comparing it against
 * every enrolled face template.
 *
 * Returns the best match whose similarity meets the matcher threshold, or `null`
 * when no enrolled template matches. Corrupt or unreadable templates are
 * skipped rather than aborting the whole search.
 */
export async function identifyEmployee(
  descriptor: number[],
): Promise<IdentifyMatch | null> {
  const profiles = await prisma.faceProfile.findMany({
    where: {
      status: "ACTIVE",
      encryptedTemplate: { not: null },
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  });

  let best: IdentifyMatch | null = null;

  for (const profile of profiles) {
    if (!profile.encryptedTemplate) {
      continue;
    }

    let storedTemplate: number[];

    try {
      const decrypted = decryptFaceTemplate(profile.encryptedTemplate);
      if ("reason" in decrypted) {
        // Template could not be decrypted
        continue;
      }
      storedTemplate = decrypted.descriptor;
    } catch {
      // Skip a template that cannot be decrypted rather than failing the login.
      continue;
    }

    const result = compareFaceDescriptors(descriptor, storedTemplate);

    if (result.isMatch && (!best || result.similarity > best.similarity)) {
      best = {
        userId: profile.user.id,
        fullName: profile.user.name,
        email: profile.user.email,
        similarity: result.similarity,
      };
    }
  }

  return best;
}
