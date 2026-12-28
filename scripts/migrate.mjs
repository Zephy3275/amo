// npm run db:migrate              apply pending db/migrations/*.sql
// npm run db:seed                 ... and then db/seed.sql (the catalogue), once
// npm run db:migrate -- --status  list applied / pending, change nothing
//
// Replaces the Supabase CLI. Connects as the database owner over
// DATABASE_URL_UNPOOLED (a direct connection: migrations should not go
// through the pooler). Each file runs in its own transaction and is
// recorded in public._migrations; the run stops at the first error.
//
// The seed is for the development branch only, so --seed also needs
// ALLOW_SEED=1 (set in the development .env.local, never for production).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { pgConnectionString } from "./lib/pg-connection.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = join(ROOT, "db", "migrations");
const SEED_FILE = join(ROOT, "db", "seed.sql");
const SEED_NAME = "seed:seed.sql";

const args = new Set(process.argv.slice(2));
const statusOnly = args.has("--status");
const withSeed = args.has("--seed");

const url = process.env.DATABASE_URL_UNPOOLED;
if (!url) fail("DATABASE_URL_UNPOOLED is missing. Put the direct (pooling OFF) connection string in .env.local (NEXT-STEPS-NEON.md A5).");
if (withSeed && process.env.ALLOW_SEED !== "1") {
  fail("Refusing to seed: ALLOW_SEED=1 is not set. Seed only the development branch (add ALLOW_SEED=1 to its .env.local).");
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

// CRLF -> LF first, so a Windows checkout and Vercel (Linux) agree.
const checksum = (sql) => createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
const files = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((name) => {
    const sql = readFileSync(join(MIGRATIONS_DIR, name), "utf8");
    return { name, sql, checksum: checksum(sql) };
  });

const host = (() => {
  try {
    return new URL(url).host;
  } catch {
    return "(unparseable URL)";
  }
})();

const client = new pg.Client({ connectionString: pgConnectionString(url) });
client.on("notice", (n) => console.log(`    ${n.severity ?? "NOTICE"}: ${n.message}`));
await client.connect();

try {
  console.log(`Database: ${host}`);

  // The migrations grant to the Data API roles and call auth.uid(), both of
  // which Neon creates when the Data API is enabled with Neon Auth.
  const { rows: [pre] } = await client.query(`
    select (select count(*)::int from pg_roles where rolname in ('anonymous', 'authenticated')) as roles,
           (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'auth' and p.proname = 'uid') as uid_fn`);
  if (pre.roles < 2 || pre.uid_fn < 1) {
    throw new Error(
      "This branch is not ready: the roles anonymous/authenticated or auth.uid() are missing.\n" +
        "Enable Neon Auth (A3), then the Data API with 'Use Neon Auth' ticked (A4), on this branch first.",
    );
  }

  // One runner at a time.
  await client.query("select pg_advisory_lock(hashtext('amo:migrations'))");
  await client.query(`
    set client_min_messages = warning; -- no "already exists, skipping" notice on every run
    create table if not exists public._migrations (
      name text primary key,
      checksum text not null,
      applied_at timestamptz not null default now()
    );
    alter table public._migrations enable row level security;
    revoke all on public._migrations from public, anonymous, authenticated;
    reset client_min_messages;
  `);
  const applied = new Map(
    (await client.query("select name, checksum, applied_at from public._migrations")).rows.map((r) => [r.name, r]),
  );

  const changed = files.filter((f) => applied.has(f.name) && applied.get(f.name).checksum !== f.checksum);
  for (const f of changed) {
    console.warn(`  WARNING ${f.name} was edited after it was applied. Never edit an applied migration: add a new one.`);
  }
  const pending = files.filter((f) => !applied.has(f.name));

  if (statusOnly) {
    for (const f of files) {
      const row = applied.get(f.name);
      console.log(`  ${row ? `applied ${row.applied_at.toISOString().slice(0, 16).replace("T", " ")}` : "PENDING         "}  ${f.name}`);
    }
    const seeded = applied.get(SEED_NAME);
    console.log(`  ${seeded ? `applied ${seeded.applied_at.toISOString().slice(0, 16).replace("T", " ")}` : "not run         "}  db/seed.sql`);
  } else {
    const apply = async (name, sql, sum, recordAs = name) => {
      console.log(`  applying ${name}`);
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into public._migrations (name, checksum) values ($1, $2)", [recordAs, sum]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw new Error(`${name} failed and was rolled back:\n  ${error.message}${error.where ? `\n  at ${error.where}` : ""}`);
      }
    };

    for (const f of pending) await apply(f.name, f.sql, f.checksum);
    console.log(pending.length ? `Applied ${pending.length} migration(s).` : "No pending migrations.");

    let seeded = false;
    if (withSeed) {
      if (applied.has(SEED_NAME)) {
        console.log("db/seed.sql was already applied; skipped.");
      } else {
        const sql = readFileSync(SEED_FILE, "utf8");
        await apply("db/seed.sql", sql, checksum(sql), SEED_NAME);
        seeded = true;
        console.log("Seeded the catalogue (db/seed.sql). Next: npm run seed (test users + 30 days of activity).");
      }
    }

    if (pending.length || seeded) {
      // PostgREST-style servers reload their schema cache on this. Neon's Data
      // API doesn't always: on 28 Dec 2026 it still answered with the old
      // tables 7 minutes later (its docs: refresh the cache after a change).
      await client.query("notify pgrst, 'reload schema'");
      console.log("\nNEXT STEP: Neon console -> this branch -> Data API -> 'Refresh schema cache'.");
      console.log("Until then the Data API may not know the new tables and columns, and code that uses them shows errors.");
      console.log("On production: refresh it BEFORE deploying that code.");
    }
  }
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
