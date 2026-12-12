// npm run seed
// 1. Creates the four test users with the Admin API (secret key).
// 2. Seeds 30 days of demo activity (opening stock, production, orders,
//    payments) through the ledger. Safe to re-run: users are reused and the
//    activity is only seeded when no stock movements exist yet.
// Requires the migrations and supabase/seed.sql first (npm run db:push).
import { createClient } from "@supabase/supabase-js";
import { seedActivity } from "./seed-activity.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!url || !secret) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local");
  process.exit(1);
}

const PASSWORD = process.env.SEED_PASSWORD ?? "Oily-demo-2026";
const TEST_USERS = [
  { key: "owner", email: "owner@oily.test", full_name: "Chantha Meas", role: "owner", facility: null },
  { key: "manager", email: "manager@oily.test", full_name: "Vannak Sok", role: "manager", facility: null },
  { key: "sales", email: "sales@oily.test", full_name: "Sreymom Kim", role: "staff_sales", facility: "PP-REF" },
  { key: "ops", email: "ops@oily.test", full_name: "Rithy Phan", role: "staff_ops", facility: "PP-REF" },
];

const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

async function must(promise, label) {
  const { data, error } = await promise;
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
}

// The catalogue (seed.sql) must be there first.
const facilities = await must(admin.from("facilities").select("id, code"), "facilities");
if (!facilities.length) {
  console.error("No facilities found. Run `npm run db:push` first (it applies migrations + supabase/seed.sql).");
  process.exit(1);
}
const facilityId = Object.fromEntries(facilities.map((f) => [f.code, f.id]));

// ---- users -----------------------------------------------------------
const existing = new Map();
for (let page = 1; ; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) throw new Error(`listUsers: ${error.message}`);
  for (const u of data.users) existing.set(u.email?.toLowerCase(), u.id);
  if (data.users.length < 1000) break;
}

const ids = {};
for (const u of TEST_USERS) {
  let id = existing.get(u.email);
  if (!id) {
    const { data, error } = await admin.auth.admin.createUser({
      email: u.email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: u.full_name },
      app_metadata: { role: u.role, ...(u.facility ? { facility_code: u.facility } : {}) },
    });
    if (error) throw new Error(`createUser ${u.email}: ${error.message}`);
    id = data.user.id;
    console.log(`  created ${u.email}`);
  } else {
    console.log(`  exists  ${u.email}`);
  }
  // Make the profile match even if it existed before (role, facility, active).
  await must(
    admin
      .from("profiles")
      .update({ full_name: u.full_name, role: u.role, facility_id: u.facility ? facilityId[u.facility] : null, active: true })
      .eq("id", id),
    `profile ${u.email}`,
  );
  ids[u.key] = id;
}

// ---- activity ----------------------------------------------------------
const { count } = await admin.from("stock_movements").select("id", { count: "exact", head: true });
if (count) {
  console.log(`Stock movements already exist (${count}); skipping demo activity.`);
} else {
  const db = {
    all: (table) => must(admin.from(table).select("*"), table),
    insert: (table, rows) => must(admin.from(table).insert(rows).select(), `insert ${table}`),
    update: (table, id, patch) => must(admin.from(table).update(patch).eq("id", id).select().single(), `update ${table}`),
  };
  await seedActivity(db, { users: ids, log: (m) => console.log(`  seeded: ${m}`) });
}

console.log(`\nDone. Sign in with any test user and the password "${PASSWORD}":`);
for (const u of TEST_USERS) console.log(`  ${u.email.padEnd(20)} ${u.role}${u.facility ? ` @ ${u.facility}` : ""}`);
