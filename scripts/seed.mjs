// npm run seed   (development branch only: needs ALLOW_SEED=1)
//
// 1. Creates the five test logins in Neon Auth (its sign-up API, like the
//    browser); existing ones are reused.
// 2. Writes their profiles (role, facility) over the owner connection.
// 3. Makes owner@amo.test a Neon Auth admin, so the Users page works, and
//    sets a starting exchange rate (4,100 riel per dollar) if there is none.
// 4. Seeds 30 days of demo activity (opening stock, production, orders,
//    payments) through the ledger, over the owner connection, in one
//    transaction. There auth.uid() is NULL, so the triggers keep the
//    historical authors and dates the story needs (a user request through
//    the Data API could not write them). Skipped when stock movements exist.
// 5. Says whose customer each demo customer is (Phase 8b): most are Sreymom's,
//    one she shares with Bopha, one Bopha's, one the owner's. Customers that
//    already belong to someone are left alone.
//
// Requires npm run db:migrate and npm run db:seed first.
import pg from "pg";
import { ORIGIN, signIn, signUp } from "./lib/neon-session.mjs";
import { pgConnectionString } from "./lib/pg-connection.mjs";
import { seedActivity } from "./seed-activity.mjs";

function fail(message) {
  console.error(message);
  process.exit(1);
}
if (process.env.ALLOW_SEED !== "1") fail("Refusing to seed: ALLOW_SEED=1 is not set. Seed only the development branch.");
const url = process.env.DATABASE_URL_UNPOOLED;
if (!url || !process.env.NEON_AUTH_BASE_URL) fail("Set DATABASE_URL_UNPOOLED and NEON_AUTH_BASE_URL in .env.local");

const PASSWORD = process.env.SEED_PASSWORD ?? "Amo-demo-2026";
const TEST_USERS = [
  { key: "owner", email: "owner@amo.test", full_name: "Chantha Meas", role: "owner", facility: null },
  { key: "manager", email: "manager@amo.test", full_name: "Vannak Sok", role: "manager", facility: null },
  { key: "sales", email: "sales@amo.test", full_name: "Sreymom Kim", role: "staff_sales", facility: "PP-REF" },
  { key: "sales2", email: "sales2@amo.test", full_name: "Bopha Lim", role: "staff_sales", facility: "PP-REF" },
  { key: "ops", email: "ops@amo.test", full_name: "Rithy Phan", role: "staff_ops", facility: "PP-REF" },
];

const db = new pg.Client({ connectionString: pgConnectionString(url) });
await db.connect();
try {
  const { rows: facilities } = await db.query("select id, code from public.facilities");
  if (!facilities.length) throw new Error("No facilities found. Run npm run db:migrate and npm run db:seed first.");
  const facilityId = Object.fromEntries(facilities.map((f) => [f.code, f.id]));

  // The triggers only accept historical authors when auth.uid() is NULL.
  const { rows: [{ uid }] } = await db.query("select auth.uid() as uid");
  if (uid !== null) throw new Error(`auth.uid() is ${uid} on the owner connection; expected NULL. The seed cannot run.`);

  // ---- logins and profiles ------------------------------------------------
  console.log(`Logins (Neon Auth, origin ${ORIGIN}):`);
  const ids = {};
  let ownerUser = null;
  for (const u of TEST_USERS) {
    const created = await signUp({ email: u.email, password: PASSWORD, name: u.full_name });
    const user = created.user ?? (await signIn(u.email, PASSWORD)).user;
    console.log(`  ${created.exists ? "exists " : "created"} ${u.email}`);
    ids[u.key] = user.id;
    if (u.key === "owner") ownerUser = user;

    await db.query(
      `insert into public.profiles (id, full_name, role, facility_id, active)
       values ($1, $2, $3, $4, true)
       on conflict (id) do update
         set full_name = excluded.full_name, role = excluded.role, facility_id = excluded.facility_id, active = true`,
      [user.id, u.full_name, u.role, u.facility ? facilityId[u.facility] : null],
    );
  }

  // ---- owner = Neon Auth admin (Users page) ------------------------------
  // Same change as the console's "Make admin" (Better Auth's role column).
  const consoleHint = "In the Neon console: Auth -> Users -> ... next to owner@amo.test -> Make admin.";
  if (ownerUser?.role === "admin") {
    console.log("  owner@amo.test is a Neon Auth admin");
  } else {
    try {
      const { rowCount } = await db.query(`update neon_auth."user" set role = 'admin' where id = $1`, [ids.owner]);
      console.log(rowCount ? "  owner@amo.test is now a Neon Auth admin" : `  owner@amo.test not found in neon_auth."user". ${consoleHint}`);
    } catch (error) {
      console.log(`  Could not make owner@amo.test a Neon Auth admin (${error.message}). ${consoleHint}`);
    }
  }

  // ---- starting exchange rate (orders can then sell any product in KHR or USD)
  const { rows: [{ rates }] } = await db.query("select count(*)::int as rates from public.exchange_rates");
  if (!rates) {
    await db.query(
      "insert into public.exchange_rates (khr_per_usd, note, created_by) values (4100, 'Demo rate (seed)', $1)",
      [ids.owner],
    );
    console.log("  exchange rate set: 4,100 riel = $1 (demo)");
  }

  // ---- 30 days of activity -------------------------------------------------
  const { rows: [{ n }] } = await db.query("select count(*)::int as n from public.stock_movements");
  if (n) {
    console.log(`\nStock movements already exist (${n}); skipping demo activity.`);
  } else {
    const adapter = {
      all: async (table) => (await db.query(`select * from public.${table}`)).rows,
      async insert(table, rows) {
        const out = [];
        for (const row of Array.isArray(rows) ? rows : [rows]) {
          const cols = Object.keys(row).filter((k) => row[k] !== undefined);
          const sql = `insert into public.${table} (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning *`;
          out.push((await db.query(sql, cols.map((c) => row[c]))).rows[0]);
        }
        return out;
      },
      async update(table, id, patch) {
        const cols = Object.keys(patch);
        const sql = `update public.${table} set ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} where id = $${cols.length + 1} returning *`;
        return (await db.query(sql, [...cols.map((c) => patch[c]), id])).rows[0];
      },
    };
    console.log("\nDemo activity:");
    await db.query("begin");
    try {
      await seedActivity(adapter, { users: ids, log: (m) => console.log(`  seeded: ${m}`) });
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  }

  // ---- whose customer is whose --------------------------------------------
  const CUSTOMERS = [
    { name: "Angkor Petro Station", of: "sales", address: "National Road 6, Siem Reap" },
    { name: "Brasith Transport", of: "sales", address: "Street 598, Toul Kork, Phnom Penh" },
    { name: "Lucky Auto Parts", of: "sales", with: "sales2", address: "Street 271, Phnom Penh" },
    { name: "សុខា យានដ្ឋាន (Sokha Garage)", of: "sales2", address: "Sivutha Boulevard, Siem Reap" },
    { name: "Mekong Logistics Co., Ltd.", of: "owner", address: "National Road 1, Kandal" },
  ];
  console.log("\nWhose customer is whose:");
  for (const c of CUSTOMERS) {
    const { rows: [mine] } = await db.query(
      `update public.customers set salesperson_id = $2, address = coalesce(address, $3)
        where name = $1 and salesperson_id is null and not for_everyone returning id`,
      [c.name, ids[c.of], c.address],
    );
    if (!mine) continue;
    if (c.with) {
      await db.query("insert into public.customer_shares (customer_id, salesperson_id) values ($1, $2) on conflict do nothing", [mine.id, ids[c.with]]);
    }
    console.log(`  ${c.name}: ${c.of}${c.with ? `, shared with ${c.with}` : ""}`);
  }

  console.log(`\nDone. Sign in with any test user and the password "${PASSWORD}":`);
  for (const u of TEST_USERS) console.log(`  ${u.email.padEnd(20)} ${u.role}${u.facility ? ` @ ${u.facility}` : ""}`);
} catch (error) {
  console.error(`\nSeed failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
