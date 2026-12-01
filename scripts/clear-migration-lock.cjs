// Clears a stuck Prisma migration advisory lock.
//
// Symptom: `prisma migrate deploy/dev` fails with
//   P1002 ... Timed out trying to acquire a postgres advisory lock
//   (SELECT pg_advisory_lock(<key>))
//
// Cause: a previous migration process crashed / was killed while holding the
// session-level advisory lock, leaving it held by a now-idle backend. New
// migration runs wait 10s for the lock and then fail.
//
// This script finds the backend(s) holding an advisory lock and terminates
// them so the next `prisma migrate` run can acquire the lock immediately.
//
// Usage:  node scripts/clear-migration-lock.cjs
//
// It connects with DIRECT_URL when present (the same endpoint Prisma Migrate
// uses), falling back to DATABASE_URL.

require("dotenv").config();
const { Client } = require("pg");

const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DIRECT_URL / DATABASE_URL is not set in the environment.");
  process.exit(1);
}

(async () => {
  const client = new Client({ connectionString });
  await client.connect();

  // Advisory locks: locktype = 'advisory'. classid holds the high 32 bits of the
  // key, objid the low 32 bits, objsubid = 1 (session) or 2 (transaction).
  const { rows } = await client.query(`
    SELECT
      a.pid,
      a.state,
      a.application_name,
      a.backend_start,
      a.query,
      l.classid,
      l.objid,
      l.objsubid
    FROM pg_locks l
    JOIN pg_stat_activity a ON a.pid = l.pid
    WHERE l.locktype = 'advisory'
      AND l.pid <> pg_backend_pid()
    ORDER BY a.backend_start
  `);

  if (rows.length === 0) {
    console.log("No advisory locks held by other sessions. Nothing to clear.");
    await client.end();
    return;
  }

  console.log("Found advisory lock(s) held by other sessions:");
  for (const r of rows) {
    console.log(
      `  pid=${r.pid} state=${r.state} app=${r.application_name} ` +
        `key=(classid=${r.classid}, objid=${r.objid}, objsubid=${r.objsubid}) ` +
        `started=${r.backend_start}`
    );
  }

  for (const r of rows) {
    // Only terminate idle / idle-in-transaction backends; never kill an active
    // query that might be doing real work.
    if (r.state === "active") {
      console.warn(
        `  Skipping pid=${r.pid}: session is 'active' (not idle). ` +
          `Wait for it to finish or terminate it manually.`
      );
      continue;
    }
    const { rowCount } = await client.query("SELECT pg_terminate_backend($1)", [
      r.pid,
    ]);
    console.log(
      `  pg_terminate_backend(${r.pid}) -> ${rowCount === 1 ? "terminated" : "no-op"}`
    );
  }

  await client.end();
  console.log("Done. Re-run your prisma migrate command.");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});