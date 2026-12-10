import { PrismaClient } from "@prisma/client";

/**
 * Pooled Postgres (Supabase `*.pooler.*:6543`, Neon `-pooler`) runs in
 * PgBouncer transaction-pooling mode. Prisma prepares statements by name
 * (`s0`, `s1`, ...); without `pgbouncer=true` those names collide across
 * pooled sessions and Postgres rejects queries with:
 *   42P05: prepared statement "s0" already exists
 * Adding `pgbouncer=true` tells Prisma to disable prepared statements for
 * pooled connections. Normalize here so a missing param in DATABASE_URL
 * can never break runtime queries again.
 */
function withPgbouncerForPooledUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const url = new URL(rawUrl);
    const isPooled =
      url.hostname.includes("pooler") || url.port === "6543";
    if (isPooled && !url.searchParams.has("pgbouncer")) {
      url.searchParams.set("pgbouncer", "true");
      return url.toString();
    }
    return rawUrl;
  } catch {
    // Not a parseable URL — let Prisma surface its own config error.
    return rawUrl;
  }
}

const databaseUrl = withPgbouncerForPooledUrl(process.env.DATABASE_URL);

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient(
    databaseUrl
      ? { datasources: { db: { url: databaseUrl } } }
      : undefined,
  );

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
