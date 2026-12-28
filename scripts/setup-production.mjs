// First-time set-up of the Neon production branch (PLAN2 Phase 8). Run from
// the AMO folder, after the migrations:
//
//   node --env-file=.env.prod.local scripts/migrate.mjs
//   node --env-file=.env.prod.local scripts/setup-production.mjs
//
// 1. AMO's one facility. The app hides facilities (Phase 7b), but orders and
//    staff logins still need one. It also becomes the default facility for
//    owner and manager orders (app_settings.default_facility_id).
//    Also a "Walk-in customer", which the order screen pins at the top.
// 2. The owner's login, created through Neon Auth's sign-up API (like the
//    browser), her owner profile, and Neon Auth's own admin role, which the
//    Users page needs to create staff logins.
//
// It only adds what is missing, so running it again changes nothing. It
// never prints a password or a connection string. It refuses an env file
// that allows seeding or mixes two Neon branches, and a database holding
// demo data (that is the development branch).
//
// Settings, from the env file (.env.prod.local: git-ignored, and a name
// Next.js never loads by itself, unlike .env.production.local):
//   DATABASE_URL, DATABASE_URL_UNPOOLED,
//   NEON_AUTH_BASE_URL, NEON_DATA_API_URL   the production branch
//   OWNER_EMAIL, OWNER_NAME                 the owner's login and her name
//   OWNER_PASSWORD                          her first password (8+ characters);
//                                           delete the line once this has run
//   FACILITY_CODE, FACILITY_NAME            optional (default HQ, "AMO Head Office")
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { ORIGIN, signIn, signUp } from "./lib/neon-session.mjs";
import { pgConnectionString } from "./lib/pg-connection.mjs";

function fail(message) {
  console.error(message);
  process.exit(1);
}

const env = process.env;
if (env.ALLOW_SEED) fail("Refusing: this env file sets ALLOW_SEED, so it is the development one. Use .env.prod.local.");
const BRANCH_KEYS = ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "NEON_AUTH_BASE_URL", "NEON_DATA_API_URL"];
const missing = [...BRANCH_KEYS, "OWNER_EMAIL", "OWNER_NAME", "OWNER_PASSWORD"].filter((k) => !env[k]?.trim());
if (missing.length) fail(`Missing in the env file: ${missing.join(", ")}`);

// Every Neon address of one branch starts with the same endpoint id (ep-...),
// so a value pasted from another branch shows up here. Ids are not secret.
const endpointOf = (value) => {
  try {
    const id = new URL(value).hostname.split(".")[0].replace(/-pooler$/, "");
    return id.startsWith("ep-") ? id : null;
  } catch {
    return null;
  }
};
const endpoints = Object.fromEntries(BRANCH_KEYS.map((k) => [k, endpointOf(env[k])]));
if (new Set(Object.values(endpoints)).size !== 1 || Object.values(endpoints).includes(null)) {
  fail(`These four settings must all come from the same Neon branch:\n${BRANCH_KEYS.map((k) => `  ${k.padEnd(22)} ${endpoints[k] ?? "(not a Neon address)"}`).join("\n")}`);
}

const owner = {
  email: env.OWNER_EMAIL.trim().toLowerCase(),
  name: env.OWNER_NAME.trim(),
  password: env.OWNER_PASSWORD,
};
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner.email)) fail("OWNER_EMAIL does not look like an e-mail address.");
if (owner.email.endsWith("@amo.test")) fail("OWNER_EMAIL is a demo address (@amo.test). Use the owner's real e-mail.");
if (owner.password.length < 8) fail("OWNER_PASSWORD needs at least 8 characters.");
const facility = {
  code: (env.FACILITY_CODE ?? "HQ").trim().toUpperCase(),
  name: (env.FACILITY_NAME ?? "AMO Head Office").trim(),
};

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationNames = readdirSync(join(ROOT, "db", "migrations")).filter((f) => f.endsWith(".sql"));

const db = new pg.Client({ connectionString: pgConnectionString(env.DATABASE_URL_UNPOOLED) });
await db.connect();
try {
  console.log(`Database: ${new URL(env.DATABASE_URL_UNPOOLED).host}`);

  // ---- the right branch: migrated, and no demo data ------------------------
  const { rows: [{ tracked }] } = await db.query("select to_regclass('public._migrations') is not null as tracked");
  const applied = new Set(tracked ? (await db.query("select name from public._migrations")).rows.map((r) => r.name) : []);
  const pending = migrationNames.filter((n) => !applied.has(n));
  if (pending.length) {
    throw new Error(`run the migrations first (node --env-file=.env.prod.local scripts/migrate.mjs). Pending: ${pending.join(", ")}`);
  }
  if (applied.has("seed:seed.sql")) throw new Error("db/seed.sql (the demo catalogue) was applied here, so this is the development branch.");
  const { rows: [demo] } = await db.query(`
    select (select count(*)::int from neon_auth."user" where email like '%@amo.test') as logins,
           (select count(*)::int from public.facilities where code in ('PP-REF', 'KD-STG', 'SR-BLND')) as facilities`);
  if (demo.logins || demo.facilities) {
    throw new Error("this database holds demo data (@amo.test logins or the demo facilities), so it is the development branch.");
  }
  const { rows: [{ uid }] } = await db.query("select auth.uid() as uid");
  if (uid !== null) throw new Error(`auth.uid() is ${uid} on the owner connection; expected NULL.`);

  // ---- 1. the facility -------------------------------------------------------
  let { rows: [fac] } = await db.query("select id, code, name from public.facilities where active order by code limit 1");
  if (fac) {
    console.log(`Facility: ${fac.code} (${fac.name}) already exists`);
  } else {
    fac = (
      await db.query("insert into public.facilities (code, name, type) values ($1, $2, 'storage') returning id, code, name", [facility.code, facility.name])
    ).rows[0];
    console.log(`Facility: created ${fac.code} (${fac.name})`);
  }
  const { rowCount: madeDefault } = await db.query(
    "update public.app_settings set default_facility_id = $1 where default_facility_id is null",
    [fac.id],
  );
  console.log(madeDefault ? "  now the default for owner and manager orders" : "  (a default facility was already set)");
  const { rows: [settings] } = await db.query("select track_stock from public.app_settings");
  console.log(`  stock tracking: ${settings?.track_stock ? "ON (unexpected: PLAN2 Phase 7b keeps it off)" : "off, as planned"}`);

  // The walk-in customer is for everyone: every salesperson sells to it, and
  // the order screen lists it first (components/forms/customer-picker.tsx).
  const { rows: walkIns } = await db.query("select name from public.customers where for_everyone");
  if (walkIns.length) {
    console.log(`Customer: "${walkIns[0].name}" already exists`);
  } else {
    await db.query("insert into public.customers (name, phone, type, terms_days, notes, for_everyone) values ('Walk-in customer', null, 'retail', 0, 'Counter sales', true)");
    console.log('Customer: created "Walk-in customer" (pinned first on the order screen; the owner may deactivate it)');
  }

  // ---- 2. the owner's login, profile and Neon Auth admin role --------------
  console.log(`Owner login (Neon Auth, origin ${ORIGIN}):`);
  const created = await signUp({ email: owner.email, password: owner.password, name: owner.name });
  let user = created.user;
  if (created.exists) {
    try {
      user = (await signIn(owner.email, owner.password)).user;
    } catch (error) {
      throw new Error(`${owner.email} already has a login, and OWNER_PASSWORD does not open it (${error.message}).`);
    }
  }
  console.log(`  ${created.exists ? "exists " : "created"} ${owner.email}`);

  await db.query(
    `insert into public.profiles (id, full_name, role, facility_id, active)
     values ($1, $2, 'owner', null, true)
     on conflict (id) do update set full_name = excluded.full_name, role = 'owner', active = true`,
    [user.id, owner.name],
  );
  console.log(`  owner profile: ${owner.name}`);

  // Same change as the console's "Make admin" (Better Auth's role column).
  const { rowCount: madeAdmin } = await db.query(
    `update neon_auth."user" set role = 'admin' where id = $1 and role is distinct from 'admin'`,
    [user.id],
  );
  const { rows: [login] } = await db.query(`select role from neon_auth."user" where id = $1`, [user.id]);
  if (login?.role !== "admin") {
    throw new Error(`could not make ${owner.email} a Neon Auth admin. In the Neon console: Auth -> Users -> ... next to her -> Make admin.`);
  }
  console.log(madeAdmin ? "  now a Neon Auth admin (her Users page can create staff logins)" : "  already a Neon Auth admin");

  // ---- what is there now ---------------------------------------------------------
  const { rows: [n] } = await db.query(`
    select (select count(*)::int from neon_auth."user") as logins,
           (select count(*)::int from public.profiles) as profiles,
           (select count(*)::int from public.products) as products,
           (select count(*)::int from public.orders) as orders`);
  console.log(`\nProduction holds ${n.logins} login(s), ${n.profiles} profile(s), ${n.products} product(s) and ${n.orders} order(s).`);
  console.log("Next: delete the OWNER_PASSWORD line from .env.prod.local, turn public sign-up off on this branch in the");
  console.log("Neon console, and add the live site's address under Better Auth -> Domains (PLAN2 Phase 8).");
} catch (error) {
  console.error(`\nSet-up stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
