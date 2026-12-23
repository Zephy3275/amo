// npm run test:db
//
// Applies db/migrations + db/seed.sql + the 30-day demo activity to PGlite
// (real Postgres compiled to WebAssembly: no server, no Docker) with a
// small stand-in for Neon, then checks ledger totals, RLS per role, the
// business flows and user admin. Exits 1 on any failure.
//
// The stand-in: the Data API roles `anonymous` / `authenticated`,
// auth.uid() read from request.jwt.claims (as pg_session_jwt does for
// PostgREST-style requests) and a neon_auth."user" table with uuid ids.
// It also starts from the worst case, "Grant public schema access" left
// ticked in the console, to prove the migrations undo those grants.
//
// What this cannot cover: the real Data API, Neon Auth and JWTs. Those are
// checked on the development branch by npm run test:rls and in the browser.
import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { seedActivity } from "./seed-activity.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIG_DIR = join(ROOT, "db", "migrations");
const migrationFiles = readdirSync(MIG_DIR).filter((f) => f.endsWith(".sql")).sort();
const seedSql = readFileSync(join(ROOT, "db", "seed.sql"), "utf8");

const db = new PGlite();
let failures = 0;
let passes = 0;
const ok = (cond, label, extra = "") => {
  if (cond) { passes++; console.log(`  PASS  ${label}`); }
  else { failures++; console.log(`  FAIL  ${label} ${extra}`); }
};

// ---------------------------------------------------------------- Neon stand-in
await db.exec(`
  create role anonymous nologin noinherit;
  create role authenticated nologin noinherit;
  grant usage on schema public to anonymous, authenticated;
  -- worst case: the console's "Grant public schema access" box was ticked
  alter default privileges in schema public grant all on tables to anonymous, authenticated;
  alter default privileges in schema public grant all on sequences to anonymous, authenticated;
  alter default privileges in schema public grant all on functions to anonymous, authenticated;

  create schema auth;
  grant usage on schema auth to anonymous, authenticated;
  create function auth.uid() returns uuid language sql stable as $$
    select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
  $$;
  grant execute on function auth.uid() to anonymous, authenticated;

  create schema neon_auth;
  create table neon_auth."user" (
    id uuid primary key default gen_random_uuid(),
    email text unique not null,
    name text not null,
    role text,
    banned boolean default false,
    "createdAt" timestamptz not null default now()
  );
`);
console.log("Neon stand-in ok");

for (const f of migrationFiles) {
  await db.exec(readFileSync(join(MIG_DIR, f), "utf8"));
  console.log(`migration ok: ${f}`);
}
await db.exec(seedSql);
console.log("seed.sql ok");

// ---------------------------------------------------------------- privileges after migrating
console.log("\nPRIVILEGES");
const fkCount = Number((await db.query(`select count(*) n from pg_constraint where conname in ('profiles_id_fkey', 'customers_user_id_fkey')`)).rows[0].n);
ok(fkCount === 2, "profiles and customers link to neon_auth.\"user\" by foreign key");
await db.exec(`
  create table public._probe (id int);
  create function public._probe_fn() returns int language sql as 'select 1';
`);
const priv = (await db.query(`
  select has_table_privilege('authenticated', 'public._probe', 'insert') as auth_insert,
         has_table_privilege('anonymous', 'public._probe', 'select') as anon_select,
         has_function_privilege('anonymous', 'public._probe_fn()', 'execute') as anon_exec,
         has_function_privilege('authenticated', 'public._probe_fn()', 'execute') as auth_exec
`)).rows[0];
ok(!priv.auth_insert && !priv.anon_select, "tables created after the migrations get no client grants", JSON.stringify(priv));
ok(!priv.anon_exec && !priv.auth_exec, "functions created after the migrations are not executable by clients", JSON.stringify(priv));
await db.exec(`drop table public._probe; drop function public._probe_fn();`);

// ---------------------------------------------------------------- users
// Logins live in neon_auth."user"; profiles are inserted like scripts/seed.mjs does.
const mkUser = async (email, name) =>
  (await db.query(`insert into neon_auth."user" (email, name) values ($1, $2) returning id`, [email, name])).rows[0].id;
const mkProfile = (id, fullName, role, facilityCode = null) =>
  db.query(
    `insert into public.profiles (id, full_name, role, facility_id)
     values ($1, $2, $3, (select id from public.facilities where code = $4))`,
    [id, fullName, role, facilityCode],
  );
const users = {
  owner: await mkUser("owner@amo.test", "Chantha Meas"),
  manager: await mkUser("manager@amo.test", "Vannak Sok"),
  sales: await mkUser("sales@amo.test", "Sreymom Kim"),
  ops: await mkUser("ops@amo.test", "Rithy Phan"),
};
await mkProfile(users.owner, "Chantha Meas", "owner");
await mkProfile(users.manager, "Vannak Sok", "manager");
await mkProfile(users.sales, "Sreymom Kim", "staff_sales", "PP-REF");
await mkProfile(users.ops, "Rithy Phan", "staff_ops", "PP-REF");
const intruder = await mkUser("signup@example.com", "Self Signup"); // signed up on their own: no profile

const profiles = (await db.query(`select p.full_name, p.role, p.active, f.code as fac from public.profiles p left join public.facilities f on f.id = p.facility_id order by p.created_at`)).rows;
console.log("profiles:", profiles.map((p) => `${p.full_name}:${p.role}:${p.active ? "active" : "INACTIVE"}:${p.fac ?? "-"}`).join(", "));
ok(profiles.length === 4 && !profiles.some((p) => p.full_name === "Self Signup"), "a self sign-up gets no profile");
ok(profiles.find((p) => p.full_name === "Sreymom Kim")?.fac === "PP-REF", "sales tied to PP-REF");
ok(!!(await db.query(`insert into public.profiles (id, full_name, role) values (gen_random_uuid(), 'Ghost', 'manager')`).then(() => false, (e) => e.message)), "a profile needs an existing Neon Auth login (FK)");
ok(!!(await db.query(`insert into public.profiles (id, full_name, role) values ($1, 'No Facility', 'staff_ops')`, [intruder]).then(() => false, (e) => e.message)), "a staff profile needs a facility, also on insert");

// ---------------------------------------------------------------- activity (owner connection: no JWT)
const adapter = {
  async all(table) { return (await db.query(`select * from public.${table}`)).rows; },
  async insert(table, rows) {
    const arr = Array.isArray(rows) ? rows : [rows];
    const out = [];
    for (const r of arr) {
      const cols = Object.keys(r).filter((k) => r[k] !== undefined);
      const sql = `insert into public.${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning *`;
      out.push((await db.query(sql, cols.map((c) => r[c]))).rows[0]);
    }
    return out;
  },
  async update(table, id, patch) {
    const cols = Object.keys(patch);
    const sql = `update public.${table} set ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} where id = $${cols.length + 1} returning *`;
    return (await db.query(sql, [...cols.map((c) => patch[c]), id])).rows[0];
  },
};
await seedActivity(adapter, { users, log: (m) => console.log(`  seeded: ${m}`) });

// The checks up to EXCHANGE RATE were written for stock tracking (Phases
// 0-7). A new database starts with tracking off (Phase 7b), so turn it on for
// them; the STOCK SWITCH section at the end checks tracking off.
const startedOff = (await db.query(`select track_stock from public.app_settings`)).rows[0]?.track_stock === false;
await db.exec(`update public.app_settings set track_stock = true`);

// ---------------------------------------------------------------- ledger checks
console.log("\nLEDGER");
const levels = Object.fromEntries((await db.query(`select code, volume_l::float as v from public.tank_levels`)).rows.map((r) => [r.code, r.v]));
const expected = { "KD-FRZ": 9500, "KD-D01": 120000, "KD-L001": 18500, "SR-E01": 38000, "SR-E02": 42000, "PP-D01": 82000, "PP-P01": 65000, "PP-P95": 71000 };
for (const [code, v] of Object.entries(expected)) ok(levels[code] === v, `tank ${code} = ${v} L`, `(got ${levels[code]})`);
const total = Object.values(levels).reduce((a, b) => a + b, 0);
ok(total === 446000, "total volume 446,000 L", `(got ${total})`);

const packaged = Object.fromEntries((await db.query(`select p.sku, sum(s.qty)::float as q from public.product_stock s join public.products p on p.id = s.product_id where p.unit = 'unit' group by p.sku`)).rows.map((r) => [r.sku, r.q]));
const expPack = { "MO-10W30-1L": 60, "EO-10W40-1L": 40, "DO-15W40-4L": 16, "EO-5W30-1L": 24, "GO-75W90-1L": 30, "BF-DOT4-500": 48 };
for (const [sku, q] of Object.entries(expPack)) ok(packaged[sku] === q, `packaged ${sku} = ${q}`, `(got ${packaged[sku]})`);

const ob = (await db.query(`select code, customer_name, status, currency, total::float, paid::float, balance::float, payment_status, days_overdue from public.order_balances order by code`)).rows;
console.table(ob);
ok(ob.length === 10, "10 orders seeded");
ok(ob.filter((o) => o.payment_status === "paid").length === 6, "6 paid");
ok(ob.filter((o) => o.payment_status === "partial").length === 1, "1 partial");
ok(ob.filter((o) => o.payment_status === "overdue").length === 1 && ob.find((o) => o.payment_status === "overdue").days_overdue === 12, "1 overdue by 12 days");
ok(ob.filter((o) => o.payment_status === "unpaid").length === 1, "1 unpaid");
ok(ob.filter((o) => o.status === "draft").length === 1 && ob.find((o) => o.status === "draft").payment_status === null, "1 draft, no payment status");
const batches = (await db.query(`select code, status, actual_qty::float from public.production_batches order by code`)).rows;
console.log("batches:", batches.map((b) => `${b.code}:${b.status}:${b.actual_qty ?? "-"}`).join(", "));
ok((await db.query(`select coalesce(sum(actual_qty),0)::float as s from public.production_batches where status='completed'`)).rows[0].s === 98800, "total produced 98,800 L");
ok((await db.query(`select count(*)::int as n from public.audit_log`)).rows[0].n > 50, "audit log populated");

// ---------------------------------------------------------------- RLS
const as = async (userId, fn) => {
  await db.exec(`set role authenticated`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: userId, role: "authenticated" })]);
  try { return await fn(); } finally {
    await db.exec(`reset role`);
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  }
};
const asAnon = async (fn) => {
  await db.exec(`set role anonymous`);
  try { return await fn(); } finally { await db.exec(`reset role`); }
};
const count = async (sql, params) => Number((await db.query(sql, params)).rows[0].n);
const fails = async (sql, params) => {
  try { await db.query(sql, params); return false; } catch (e) { return e.message; }
};

console.log("\nRLS");
await as(users.sales, async () => {
  ok(await count(`select count(*) n from public.product_costs`) === 0, "sales cannot read product_costs");
  ok(!!(await fails(`insert into public.product_costs (product_id, cost_price, currency) select id, 1, 'USD' from public.products limit 1`)), "sales cannot insert product_costs");
  ok(await count(`select count(*) n from public.audit_log`) === 0, "sales cannot read audit_log");
  const fac = await count(`select count(distinct facility_id) n from public.orders`);
  ok(fac === 1, "sales sees only own-facility orders");
  ok(await count(`select count(*) n from public.order_balances where facility_code <> 'PP-REF'`) === 0, "order_balances respects RLS for sales");
  ok(await count(`select count(*) n from public.customers`) === 6, "sales reads customers");
  ok(!!(await fails(`insert into public.stock_movements (type, product_id, to_tank_id, facility_id, qty) select 'IN', product_id, id, facility_id, 1 from public.tanks where code = 'PP-D01'`)), "sales cannot insert stock movements");
  ok(!!(await fails(`update public.payments set amount = 1`)), "sales cannot update payments");
  ok(!!(await fails(`delete from public.orders`)), "sales cannot delete orders");
  ok(!!(await fails(`update public.orders set status = 'confirmed'`)), "sales cannot write order status directly");
  ok(!!(await fails(`insert into public.orders (customer_id, facility_id, currency, status) select c.id, f.id, 'KHR', 'confirmed' from public.customers c, public.facilities f where f.code='PP-REF' limit 1`)), "sales cannot insert a confirmed order");
  await db.query(`update public.profiles set role = 'owner' where id = auth.uid()`).catch(() => {});
  ok(await count(`select count(*) n from public.profiles where role = 'owner'`) === 0, "sales cannot promote self (no rows changed)");
  ok(!!(await fails(`select public.admin_upsert_profile(auth.uid(), 'Sreymom Kim', 'owner')`)), "sales cannot promote self through admin_upsert_profile");
  ok(await count(`select count(*) n from public.tank_levels`) === 8, "sales sees all tank levels");
  ok(await count(`select count(*) n from public.tank_levels where code='PP-D01' and volume_l = 82000`) === 1, "tank level correct under sales RLS");
  ok(!!(await fails(`select public.tank_volume(id) from public.tanks limit 1`)), "internal tank_volume() not callable");
});

await as(users.ops, async () => {
  ok(await count(`select count(*) n from public.customers`) === 0, "ops cannot read customers");
  ok(await count(`select count(*) n from public.payments`) === 0, "ops cannot read payments");
  ok(await count(`select count(*) n from public.product_costs`) === 0, "ops cannot read product_costs");
  ok(!!(await fails(`insert into public.stock_movements (type, product_id, to_tank_id, facility_id, qty, reason) select 'IN', product_id, id, facility_id, 10, 'test' from public.tanks where code = 'KD-D01'`)), "ops cannot move stock at another facility");
  const before = await count(`select volume_l n from public.tank_levels where code = 'PP-D01'`);
  await db.query(`insert into public.stock_movements (type, product_id, to_tank_id, facility_id, qty, reason) select 'IN', product_id, id, facility_id, 1000, 'Delivery from supplier' from public.tanks where code = 'PP-D01'`);
  ok(await count(`select volume_l n from public.tank_levels where code = 'PP-D01'`) === before + 1000, "ops IN movement raises own tank level");
  ok(!!(await fails(`insert into public.stock_movements (type, product_id, from_tank_id, facility_id, qty) select 'OUT', product_id, id, facility_id, 999999 from public.tanks where code = 'PP-D01'`)), "cannot take a tank below zero");
  ok(!!(await fails(`insert into public.stock_movements (type, product_id, to_tank_id, facility_id, qty) select 'IN', product_id, id, facility_id, 50000 from public.tanks where code = 'PP-D01'`)), "cannot overflow a tank");
  ok(!!(await fails(`insert into public.stock_movements (type, product_id, from_tank_id, facility_id, qty) select 'ADJUSTMENT', product_id, id, facility_id, 5 from public.tanks where code = 'PP-D01'`)), "adjustment without reason rejected");
  // put PP-D01 back to the seeded level with a reasoned adjustment
  await db.query(`insert into public.stock_movements (type, product_id, from_tank_id, facility_id, qty, reason) select 'ADJUSTMENT', product_id, id, facility_id, 1000, 'Test reversal' from public.tanks where code = 'PP-D01'`);
  ok(!!(await fails(`update public.stock_movements set qty = 1`)), "stock movements are immutable");
});

await as(users.manager, async () => {
  ok(await count(`select count(*) n from public.product_costs`) === 0, "manager cannot read product_costs");
  ok(await count(`select count(*) n from public.audit_log where table_name = 'product_costs'`) === 0, "manager cannot read cost audit rows");
  ok(await count(`select count(*) n from public.audit_log`) > 0, "manager reads audit log");
  ok(await count(`select count(*) n from public.orders`) === 10, "manager reads all orders");
});

await as(users.owner, async () => {
  ok(await count(`select count(*) n from public.product_costs`) === 12, "owner reads product_costs");
  ok(await count(`select count(*) n from public.audit_log where table_name = 'product_costs'`) > 0, "owner reads cost audit rows");
});

await as(intruder, async () => {
  ok(await count(`select count(*) n from public.products`) === 0, "self sign-up (no profile) sees no products");
  ok(await count(`select count(*) n from public.customers`) === 0, "self sign-up (no profile) sees no customers");
  ok(await count(`select count(*) n from public.profiles`) === 0, "self sign-up (no profile) sees no profiles");
});

await asAnon(async () => {
  ok(!!(await fails(`select * from public.products`)), "anonymous has no table access");
  ok(!!(await fails(`select public.current_user_role()`)), "anonymous cannot call the helper functions");
});

// ---------------------------------------------------------------- user admin
console.log("\nUSER ADMIN");
const newcomer = await mkUser("new.staff@amo.test", "Dara Chan");
const ppRef = (await db.query(`select id from public.facilities where code = 'PP-REF'`)).rows[0].id;
await as(users.manager, async () => {
  ok(!!(await fails(`select public.admin_upsert_profile($1, 'Dara Chan', 'staff_sales', $2)`, [newcomer, ppRef])), "manager cannot create profiles");
});
await as(users.owner, async () => {
  ok(!!(await fails(`select public.admin_upsert_profile($1, 'Dara Chan', 'staff_sales')`, [newcomer])), "staff profile without a facility rejected");
  ok(!!(await fails(`select public.admin_upsert_profile(gen_random_uuid(), 'Ghost', 'manager')`)), "profile for a login that does not exist rejected");
  ok(!!(await fails(`select public.admin_upsert_profile($1, '  ', 'manager')`, [newcomer])), "blank name rejected");
  await db.query(`select public.admin_upsert_profile($1, ' Dara Chan ', 'staff_sales', $2)`, [newcomer, ppRef]);
  const p = (await db.query(`select full_name, role, active, facility_id from public.profiles where id = $1`, [newcomer])).rows[0];
  ok(p?.full_name === "Dara Chan" && p.role === "staff_sales" && p.active && p.facility_id === ppRef, "owner creates a staff profile (name trimmed)");
  await db.query(`select public.admin_upsert_profile($1, 'Dara Chan', 'staff_ops', $2, false)`, [newcomer, ppRef]);
  const q = (await db.query(`select role, active from public.profiles where id = $1`, [newcomer])).rows[0];
  ok(q.role === "staff_ops" && q.active === false, "the same call updates role and deactivates");
  ok(!!(await fails(`select public.admin_upsert_profile(auth.uid(), 'Chantha Meas', 'manager')`)), "the last active owner cannot demote themselves");
  ok(await count(`select count(*) n from public.audit_log where table_name = 'profiles' and row_id = $1 and user_id = auth.uid()`, [newcomer]) === 2, "profile changes are audited with the owner as author");
});
await as(newcomer, async () => {
  ok(await count(`select count(*) n from public.products`) === 0, "a deactivated user sees nothing");
});
await asAnon(async () => {
  ok(!!(await fails(`select public.admin_upsert_profile($1, 'X', 'owner')`, [newcomer])), "anonymous cannot call admin_upsert_profile");
});

// ---------------------------------------------------------------- business flows
console.log("\nFLOWS");
let orderId;
await as(users.sales, async () => {
  const cust = (await db.query(`select id from public.customers where name = 'Angkor Petro Station'`)).rows[0].id;
  const fac = (await db.query(`select id from public.facilities where code = 'PP-REF'`)).rows[0].id;
  const dsl = (await db.query(`select id from public.products where sku = 'DSL'`)).rows[0].id;
  const tank = (await db.query(`select id from public.tanks where code = 'PP-D01'`)).rows[0].id;
  const usd = (await db.query(`select id from public.products where sku = 'EO-5W30-1L'`)).rows[0].id;

  ok(!!(await fails(`select public.create_order($1, $2, 'KHR', $3::jsonb)`, [cust, fac, JSON.stringify([{ product_id: usd, qty: 1 }])])), "USD product rejected on a KHR order");
  const kd = (await db.query(`select id from public.facilities where code = 'KD-STG'`)).rows[0].id;
  ok(!!(await fails(`select public.create_order($1, $2, 'KHR', $3::jsonb)`, [cust, kd, JSON.stringify([{ product_id: dsl, tank_id: tank, qty: 10 }])])), "sales cannot create orders for another facility");

  const before = Number((await db.query(`select volume_l from public.tank_levels where code = 'PP-D01'`)).rows[0].volume_l);
  orderId = (await db.query(`select public.create_order($1, $2, 'KHR', $3::jsonb, 0, 'test', true) as id`, [cust, fac, JSON.stringify([{ product_id: dsl, tank_id: tank, qty: 10000 }])])).rows[0].id;
  const after = Number((await db.query(`select volume_l from public.tank_levels where code = 'PP-D01'`)).rows[0].volume_l);
  ok(before - after === 10000, "confirming a 10,000 L order drops the tank by 10,000 L");
  const o = (await db.query(`select total::float, unit_price::float, status, payment_status, balance::float from public.order_balances b join public.order_items i on i.order_id = b.order_id where b.order_id = $1`, [orderId])).rows[0];
  ok(o.status === "confirmed" && o.total === 42000000 && o.unit_price === 4200, "price copied from product (4,200 KHR/L), total 42,000,000");
  ok(o.payment_status === "unpaid", "new confirmed order is unpaid");
  ok(!!(await fails(`insert into public.payments (order_id, amount, currency, method) values ($1, 100, 'USD', 'cash')`, [orderId])), "payment currency must match order");
  ok(!!(await fails(`insert into public.payments (order_id, amount, currency, method) values ($1, 50000000, 'KHR', 'cash')`, [orderId])), "overpayment rejected");
  await db.query(`insert into public.payments (order_id, amount, currency, method) values ($1, 12000000, 'KHR', 'cash')`, [orderId]);
  ok((await db.query(`select payment_status from public.order_balances where order_id = $1`, [orderId])).rows[0].payment_status === "partial", "split payment -> partial");
  await db.query(`insert into public.payments (order_id, amount, currency, method, reference) values ($1, 30000000, 'KHR', 'bank_transfer', 'ABA-1')`, [orderId]);
  const paid = (await db.query(`select payment_status, balance::float from public.order_balances where order_id = $1`, [orderId])).rows[0];
  ok(paid.payment_status === "paid" && paid.balance === 0, "second payment settles the order");
  ok(!!(await fails(`select public.void_payment(id, 'wrong amount') from public.payments where order_id = $1 limit 1`, [orderId])), "sales cannot void payments");
  ok(!!(await fails(`select public.cancel_order($1, 'mistake')`, [orderId])), "sales cannot cancel a confirmed order");
});

await as(users.manager, async () => {
  ok(!!(await fails(`select public.void_payment(id, '') from public.payments where order_id = $1 limit 1`, [orderId])), "void needs a reason");
  await db.query(`select public.void_payment(id, 'Duplicate entry') from public.payments where order_id = $1`, [orderId]);
  ok((await db.query(`select payment_status from public.order_balances where order_id = $1`, [orderId])).rows[0].payment_status === "unpaid", "voided payments no longer count");
  const before = Number((await db.query(`select volume_l from public.tank_levels where code = 'PP-D01'`)).rows[0].volume_l);
  await db.query(`select public.cancel_order($1, 'Customer cancelled')`, [orderId]);
  const after = Number((await db.query(`select volume_l from public.tank_levels where code = 'PP-D01'`)).rows[0].volume_l);
  ok(after - before === 10000, "cancelling a confirmed order reverses the stock");
  ok((await db.query(`select status from public.orders where id = $1`, [orderId])).rows[0].status === "cancelled", "order cancelled (not deleted)");
});

await as(users.ops, async () => {
  const b = (await db.query(`select id, code from public.production_batches where status = 'in_progress' limit 1`)).rows[0];
  ok(!!(await fails(`select public.complete_batch($1, 50000)`, [b.id])), `completing ${b.code} with 50,000 L overflows PP-D01 -> rejected`);
  const before = Number((await db.query(`select volume_l from public.tank_levels where code = 'PP-D01'`)).rows[0].volume_l);
  await db.query(`select public.complete_batch($1, 14800)`, [b.id]);
  const after = Number((await db.query(`select volume_l from public.tank_levels where code = 'PP-D01'`)).rows[0].volume_l);
  ok(after - before === 14800, "complete_batch posts an IN movement");
  const sr = (await db.query(`select id from public.production_batches where status = 'scheduled' and facility_id = (select id from public.facilities where code = 'SR-BLND') limit 1`)).rows[0];
  ok(!!(await fails(`select public.start_batch($1)`, [sr.id])), "ops cannot run batches at another facility");
  const nb = await db.query(`insert into public.production_batches (facility_id, product_id, output_tank_id, target_qty) select t.facility_id, t.product_id, t.id, 5000 from public.tanks t where t.code = 'PP-P01' returning code, status`);
  ok(nb.rows[0].status === "scheduled" && /^B-\d{4}-\d{3}$/.test(nb.rows[0].code), `ops creates batch ${nb.rows[0].code}`);
});

console.log("\nWRITE RPCS");
await as(users.ops, async () => {
  const before = Number((await db.query(`select volume_l from public.tank_levels where code = 'PP-P01'`)).rows[0].volume_l);
  const id = (await db.query(`select public.record_movement('IN', t.product_id, 100, null, t.id, null, 'Supplier delivery') as id from public.tanks t where t.code = 'PP-P01'`)).rows[0].id;
  const after = Number((await db.query(`select volume_l from public.tank_levels where code = 'PP-P01'`)).rows[0].volume_l);
  ok(!!id && after - before === 100, "record_movement IN (+100 L) as ops");
  const mv = (await db.query(`select created_by, f.code from public.stock_movements m join public.facilities f on f.id = m.facility_id where m.id = $1`, [id])).rows[0];
  ok(mv.created_by === users.ops && mv.code === "PP-REF", "movement author + facility filled by trigger");
  ok(!!(await fails(`select public.record_movement('OUT', p.id, 1, null, null, f.id, 'x') from public.products p, public.facilities f where p.sku = 'BF-DOT4-500' and f.code = 'KD-STG'`)), "ops cannot record packaged stock at another facility");
  const bid = (await db.query(`select public.create_batch(t.facility_id, t.product_id, 2000, t.id, current_date + 3) as id from public.tanks t where t.code = 'PP-P95'`)).rows[0].id;
  const b = (await db.query(`select code, status from public.production_batches where id = $1`, [bid])).rows[0];
  ok(b.status === "scheduled" && /^B-/.test(b.code), `create_batch -> ${b.code}`);
});
await as(users.sales, async () => {
  const o = (await db.query(`select order_id, balance from public.order_balances where payment_status = 'unpaid' and currency = 'USD' limit 1`)).rows[0];
  const pid = (await db.query(`select public.record_payment($1, $2, 'khqr', 'KHQR-1') as id`, [o.order_id, o.balance])).rows[0].id;
  const p = (await db.query(`select currency, received_by from public.payments where id = $1`, [pid])).rows[0];
  ok(p.currency === "USD" && p.received_by === users.sales, "record_payment takes the order currency and the caller as receiver");
  ok((await db.query(`select payment_status from public.order_balances where order_id = $1`, [o.order_id])).rows[0].payment_status === "paid", "record_payment settles the order");
  ok(!!(await fails(`select public.create_batch(t.facility_id, t.product_id, 10, t.id) from public.tanks t where t.code = 'PP-P01'`)), "sales cannot create batches");
});
const kdOrder = (await db.query(`select order_id from public.order_balances where facility_code = 'KD-STG' and status = 'confirmed' limit 1`)).rows[0].order_id;
await as(users.sales, async () => {
  ok(!!(await fails(`select public.record_payment($1, 1, 'cash')`, [kdOrder])), "sales cannot pay an order of another facility");
});

// ---------------------------------------------------------------- exchange rate
console.log("\nEXCHANGE RATE");
const orderSql = (currency, item) =>
  `select public.create_order(c.id, f.id, '${currency}', jsonb_build_array(${item})) as id
     from public.customers c, public.facilities f, public.products p, public.tanks t
    where c.name = 'Angkor Petro Station' and f.code = 'PP-REF' and p.sku = 'EO-5W30-1L' and t.code = 'PP-D01'`;
const OIL_2_UNITS = `jsonb_build_object('product_id', p.id, 'qty', 2)`; // $7.50 per unit
const DIESEL_10000 = `jsonb_build_object('product_id', t.product_id, 'tank_id', t.id, 'qty', 10000)`; // 4,200 riel per litre
const line = async (orderId) =>
  (await db.query(`select i.unit_price::float up, i.line_total::float lt, o.khr_per_usd::float r from public.order_items i join public.orders o on o.id = i.order_id where o.id = $1`, [orderId])).rows[0];

await as(users.sales, async () => {
  const msg = await fails(orderSql("KHR", OIL_2_UNITS));
  ok(/exchange rate/.test(msg || ""), "before any rate is set, a product in the other currency is refused with a hint", msg);
  ok(!!(await fails(`insert into public.exchange_rates (khr_per_usd) values (4100)`)), "sales cannot set the exchange rate");
});
await as(users.manager, async () => {
  ok(!!(await fails(`insert into public.exchange_rates (khr_per_usd) values (41)`)), "an implausible rate (41) is refused");
  ok(!!(await fails(`insert into public.exchange_rates (khr_per_usd, created_by) values (4100, $1)`, [users.owner])), "the rate's author cannot be forged");
  await db.query(`insert into public.exchange_rates (khr_per_usd, note) values (4100, 'NBC rate')`);
  ok(await count(`select count(*) n from public.exchange_rates where created_by = auth.uid() and khr_per_usd = 4100`) === 1, "manager sets 4,100 riel per dollar (author filled in)");
  ok(!!(await fails(`update public.exchange_rates set khr_per_usd = 1`)), "a rate cannot be edited afterwards (add a new one)");
});
let usdOrder;
await as(users.sales, async () => {
  ok(await count(`select count(*) n from public.exchange_rates`) === 1, "sales can read the rate");
  const khrOrder = (await db.query(orderSql("KHR", OIL_2_UNITS))).rows[0].id;
  const k = await line(khrOrder);
  ok(k.up === 30750 && k.lt === 61500 && k.r === 4100, "USD product on a KHR order: $7.50 -> 30,750 riel per unit", JSON.stringify(k));
  usdOrder = (await db.query(orderSql("USD", DIESEL_10000))).rows[0].id;
  const u = await line(usdOrder);
  ok(u.up === 1.02439 && u.lt === 10243.9, "diesel on a USD order: 4,200 riel -> $1.024390/L, 10,000 L = $10,243.90 (exact)", JSON.stringify(u));
  const b = (await db.query(`select total::float t, currency, khr_per_usd::float r from public.order_balances where order_id = $1`, [usdOrder])).rows[0];
  ok(b.t === 10243.9 && b.currency === "USD" && b.r === 4100, "the order total is in dollars only and shows the rate used");
});
await as(users.owner, async () => {
  await db.query(`insert into public.exchange_rates (khr_per_usd) values (4000)`);
  const kept = await line(usdOrder);
  ok(kept.up === 1.02439 && kept.r === 4100, "an existing order keeps its rate and prices when the rate changes", JSON.stringify(kept));
  const fresh = await line((await db.query(orderSql("KHR", OIL_2_UNITS))).rows[0].id);
  ok(fresh.up === 30000 && fresh.r === 4000, "new orders use the new rate ($7.50 -> 30,000 riel)", JSON.stringify(fresh));
});
await asAnon(async () => {
  ok(!!(await fails(`select * from public.exchange_rates`)), "anonymous cannot read the exchange rate");
});

// ---------------------------------------------------------------- discounts (owner + manager only)
console.log("\nDISCOUNTS");
const discountOrderSql = (discount) =>
  `select public.create_order(c.id, f.id, 'USD', jsonb_build_array(jsonb_build_object('product_id', p.id, 'qty', 2)), ${discount}) as id
     from public.customers c, public.facilities f, public.products p
    where c.name = 'Angkor Petro Station' and f.code = 'PP-REF' and p.sku = 'EO-5W30-1L'`;
const discountOf = async (orderId) => Number((await db.query(`select discount from public.orders where id = $1`, [orderId])).rows[0].discount);
let salesDraft;
await as(users.sales, async () => {
  const msg = await fails(discountOrderSql(1));
  ok(/Only an owner or manager can give a discount/.test(msg || ""), "sales cannot give a discount on a new order", msg);
  salesDraft = (await db.query(discountOrderSql(0))).rows[0].id;
  ok(!!salesDraft, "sales still creates orders without a discount");
  const upd = await fails(`update public.orders set discount = 1 where id = $1`, [salesDraft]);
  ok(/Only an owner or manager can give a discount/.test(upd || ""), "sales cannot add a discount to a draft afterwards", upd);
});
await as(users.manager, async () => {
  ok((await discountOf((await db.query(discountOrderSql(1))).rows[0].id)) === 1, "manager gives a discount on a new order");
  await db.query(`update public.orders set discount = 2 where id = $1`, [salesDraft]);
  ok((await discountOf(salesDraft)) === 2, "manager adds a discount to a sales draft");
});
await as(users.owner, async () => {
  ok((await discountOf((await db.query(discountOrderSql(1.5))).rows[0].id)) === 1.5, "owner gives a discount on a new order");
});
await as(users.sales, async () => {
  await db.query(`update public.orders set notes = 'call before delivery' where id = $1`, [salesDraft]);
  const row = (await db.query(`select notes, discount::float d from public.orders where id = $1`, [salesDraft])).rows[0];
  ok(row.notes === "call before delivery" && row.d === 2, "sales still edits other fields of a draft that has a discount", JSON.stringify(row));
  await db.query(`update public.orders set discount = 0 where id = $1`, [salesDraft]);
  ok((await discountOf(salesDraft)) === 0, "sales may remove a discount");
});

// ---------------------------------------------------------------- stock switch (Phase 7b)
console.log("\nSTOCK SWITCH");
ok(startedOff, "a new database starts with stock tracking off");
ok(await count(`select count(*) n from public.app_settings`) === 1, "one settings row");
ok(!!(await fails(`insert into public.app_settings (track_stock) values (true)`)), "a second settings row is refused");
await db.exec(`update public.app_settings set track_stock = false`);

const x = (await db.query(`
  select (select id from public.customers where name = 'Angkor Petro Station') as cust,
         (select id from public.facilities where code = 'KD-STG') as kd,
         (select id from public.facilities where code = 'SR-BLND') as sr,
         (select id from public.products where sku = 'DSL') as dsl,
         (select id from public.products where sku = 'BF-DOT4-500') as brake,
         (select id from public.tanks where code = 'KD-D01') as kd_tank`)).rows[0];
const movesOf = (orderId) => count(`select count(*) n from public.stock_movements where order_id = $1`, [orderId]);
const levelOf = async (code) => Number((await db.query(`select volume_l from public.tank_levels where code = $1`, [code])).rows[0].volume_l);
const packagedAt = async (sku, facility) =>
  Number((await db.query(
    `select coalesce(sum(s.qty), 0) as q from public.product_stock s
       join public.products p on p.id = s.product_id join public.facilities f on f.id = s.facility_id
      where p.sku = $1 and f.code = $2`, [sku, facility])).rows[0].q);
const facilityOf = async (orderId) => (await db.query(`select facility_code from public.order_balances where order_id = $1`, [orderId])).rows[0]?.facility_code;
const createOff = (facility, items, confirm = true) =>
  db.query(`select public.create_order($1, $2, 'KHR', $3::jsonb, 0, null, $4) as id`, [x.cust, facility, JSON.stringify(items), confirm]);

let offOrder;
await as(users.sales, async () => {
  const tankBefore = await levelOf("PP-D01");
  const brakeBefore = await packagedAt("BF-DOT4-500", "PP-REF");
  // no facility, no tank, more litres than any tank holds, more brake fluid than PP-REF has
  offOrder = (await createOff(null, [{ product_id: x.dsl, qty: 999999 }, { product_id: x.brake, qty: brakeBefore + 100 }])).rows[0].id;
  const o = (await db.query(`select status, facility_code from public.order_balances where order_id = $1`, [offOrder])).rows[0];
  ok(o?.status === "confirmed", "tracking off: sales confirms an order with no facility and no tank, larger than the stock");
  ok(o?.facility_code === "PP-REF", "the order gets the sales person's own facility", JSON.stringify(o));
  ok((await movesOf(offOrder)) === 0, "confirming moves no stock");
  ok((await levelOf("PP-D01")) === tankBefore && (await packagedAt("BF-DOT4-500", "PP-REF")) === brakeBefore, "tank and packaged stock are unchanged");
  ok(!!(await fails(`select public.create_order($1, $2, 'KHR', $3::jsonb)`, [x.cust, x.kd, JSON.stringify([{ product_id: x.brake, qty: 1 }])])), "sales still cannot create orders for another facility");
  const msg = await fails(`select public.create_order($1, null, 'KHR', $2::jsonb)`, [x.cust, JSON.stringify([{ product_id: x.dsl, tank_id: x.kd_tank, qty: 1 }])]);
  ok(/not at this order's facility/.test(msg || ""), "a tank, when given, is still checked", msg);
  const draft = (await createOff(null, [{ product_id: x.brake, qty: 1 }], false)).rows[0].id;
  await db.query(`select public.confirm_order($1)`, [draft]);
  ok((await movesOf(draft)) === 0 && (await db.query(`select status from public.orders where id = $1`, [draft])).rows[0].status === "confirmed", "a draft confirmed later moves no stock either");
  ok((await db.query(`select public.order_facility_id() as f`)).rows[0].f === (await db.query(`select id from public.facilities where code = 'PP-REF'`)).rows[0].id, "order_facility_id() is the sales person's facility");
  ok(!!(await fails(`select public.stock_tracked()`)), "internal stock_tracked() not callable");
});

await as(users.manager, async () => {
  const first = (await createOff(null, [{ product_id: x.brake, qty: 2 }])).rows[0].id;
  ok((await facilityOf(first)) === "KD-STG", "manager orders without a facility go to the first active facility (no default set)", await facilityOf(first));
  await db.query(`select public.cancel_order($1, 'Phase 7b check')`, [offOrder]);
  ok((await db.query(`select status from public.orders where id = $1`, [offOrder])).rows[0].status === "cancelled" && (await movesOf(offOrder)) === 0, "cancelling an order confirmed without tracking moves no stock");
});

console.log("\nSETTINGS");
const settings = async () => (await db.query(`select track_stock, default_facility_id from public.app_settings`)).rows[0];
for (const [name, id] of [["sales", users.sales], ["ops", users.ops], ["manager", users.manager]]) {
  await as(id, async () => {
    ok(await count(`select count(*) n from public.app_settings`) === 1, `${name} reads the settings`);
    await db.query(`update public.app_settings set track_stock = true, default_facility_id = $1`, [x.sr]).catch(() => {});
  });
  const s = await settings();
  ok(s.track_stock === false && s.default_facility_id === null, `${name} cannot change the settings (no rows changed)`, JSON.stringify(s));
}
await as(users.owner, async () => {
  await db.query(`update public.app_settings set default_facility_id = $1`, [x.sr]);
  ok(await count(`select count(*) n from public.audit_log where table_name = 'app_settings' and user_id = auth.uid()`) === 1, "the owner changes the default facility (audited)");
  ok(!!(await fails(`insert into public.app_settings (track_stock) values (true)`)), "the owner cannot add a settings row");
  ok(!!(await fails(`delete from public.app_settings`)), "the owner cannot delete the settings");
});
await as(users.manager, async () => {
  const id = (await createOff(null, [{ product_id: x.brake, qty: 1 }])).rows[0].id;
  ok((await facilityOf(id)) === "SR-BLND", "manager orders then go to the default facility in the settings", await facilityOf(id));
});
await as(users.owner, async () => {
  await db.query(`update public.app_settings set track_stock = true`);
  const msg = await fails(`select public.create_order($1, null, 'KHR', $2::jsonb)`, [x.cust, JSON.stringify([{ product_id: x.dsl, qty: 1 }])]);
  ok(/Choose a tank/.test(msg || ""), "with tracking switched back on, a litre line needs a tank again", msg);
  await db.query(`update public.app_settings set track_stock = false`);
});
await as(intruder, async () => {
  ok(await count(`select count(*) n from public.app_settings`) === 0, "self sign-up (no profile) sees no settings");
});
await asAnon(async () => {
  ok(!!(await fails(`select * from public.app_settings`)), "anonymous cannot read the settings");
  ok(!!(await fails(`select public.order_facility_id()`)), "anonymous cannot call order_facility_id()");
});

// ---------------------------------------------------------------- packs, samples, prices, areas (Phase 7c)
console.log("\nPACKS, SAMPLES, PRICES, AREAS");
const p7 = (await db.query(`
  select (select id from public.products where sku = 'EO-5W30-1L') as oil,
         (select id from public.products where sku = 'GO-75W90-1L') as gear,
         (select id from public.products where sku = 'DSL') as dsl,
         (select id from public.customers where name = 'Angkor Petro Station') as cust`)).rows[0];
const lineOf = async (orderId) =>
  (await db.query(`select pack_size, is_sample, unit_price::float as up, line_total::float as lt from public.order_items where order_id = $1 order by id`, [orderId])).rows;
const order7 = (currency, items, confirm = false) =>
  db.query(`select public.create_order($1, null, $2, $3::jsonb, 0, null, $4) as id`, [p7.cust, currency, JSON.stringify(items), confirm]);

await as(users.sales, async () => {
  ok(!!(await fails(`insert into public.product_boxes (product_id, bottles, box_price) values ($1, 24, 160)`, [p7.oil])), "sales cannot add box sizes");
});
await as(users.owner, async () => {
  await db.query(`insert into public.product_boxes (product_id, bottles, box_price) values ($1, 24, 160), ($1, 6, null)`, [p7.oil]);
  ok(await count(`select count(*) n from public.product_boxes where product_id = $1 and active`, [p7.oil]) === 2, "owner adds boxes of 24 ($160) and of 6 (no box price)");
  ok(!!(await fails(`insert into public.product_boxes (product_id, bottles) values ($1, 12)`, [p7.dsl])), "a product sold by the litre has no boxes");
  ok(!!(await fails(`delete from public.product_boxes where product_id = $1`, [p7.oil])), "box sizes are never deleted (deactivated instead)");
  await db.query(`update public.products set price_varies = true where id = $1`, [p7.gear]);
});

let salesPriced;
await as(users.sales, async () => {
  const id = (await order7("USD", [
    { product_id: p7.oil, qty: 2, pack_size: 24 },
    { product_id: p7.oil, qty: 1, pack_size: 6 },
    { product_id: p7.oil, qty: 3 },
    { product_id: p7.oil, qty: 1, is_sample: true },
  ])).rows[0].id;
  const lines7 = await lineOf(id); // ids are random: find each line by what it is
  const box24 = lines7.find((l) => l.pack_size === 24);
  const box6 = lines7.find((l) => l.pack_size === 6);
  const single = lines7.find((l) => l.pack_size === 1 && !l.is_sample);
  const sample = lines7.find((l) => l.is_sample);
  ok(box24.up === 160 && box24.lt === 320, "a box of 24 takes the box price ($160 each)", JSON.stringify(box24));
  ok(box6.up === 45, "a box of 6 without a box price is 6 bottles at the bottle price ($45)", JSON.stringify(box6));
  ok(single.up === 7.5 && single.pack_size === 1, "single bottles keep the bottle price", JSON.stringify(single));
  ok(sample.up === 0 && sample.lt === 0 && sample.is_sample, "sales gives a free sample: price 0", JSON.stringify(sample));
  const b = (await db.query(`select total::float t, units::float u, boxes::float bx, samples::float s from public.order_balances where order_id = $1`, [id])).rows[0];
  ok(b.t === 387.5 && b.u === 57 && b.bx === 3 && b.s === 1, "order: $387.50; 57 bottles sold (the sample apart), 3 boxes, 1 sample", JSON.stringify(b));
  const k = (await order7("KHR", [{ product_id: p7.oil, qty: 1, pack_size: 24 }])).rows[0].id;
  ok((await lineOf(k))[0].up === 640000, "a box price converts at the order's rate ($160 -> ៛640,000)");
  const one = (await order7("USD", [{ product_id: p7.oil, qty: 1 }])).rows[0].id;
  await db.query(`update public.order_items set pack_size = 24 where order_id = $1`, [one]);
  ok((await lineOf(one))[0].up === 160, "changing a draft line to a box re-prices it");
  ok(!!(await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: p7.oil, qty: 1, pack_size: 12 }])])), "a box size the product isn't sold in is refused");
  ok(!!(await fails(`select public.create_order($1, null, 'KHR', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: p7.dsl, qty: 100, pack_size: 2 }])])), "a litre product can't be sold in boxes");
  const msg = await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: p7.gear, qty: 1, price: 9.99 }])]);
  ok(/Only an owner or manager can set the price/.test(msg || ""), "sales cannot type a price, even for a 'price changes often' product", msg);
  ok(!!(await fails(`insert into public.order_items (order_id, product_id, qty, unit_price) values ($1, $2, 1, 1)`, [one, p7.oil])), "a client can never send unit_price");
  salesPriced = (await order7("USD", [{ product_id: p7.gear, qty: 2 }])).rows[0].id;
  ok((await lineOf(salesPriced))[0].up === 6, "a 'price changes often' product starts at its list price ($6.00)");
});
await as(users.manager, async () => {
  const id = (await order7("USD", [{ product_id: p7.gear, qty: 2, price: 9.99 }])).rows[0].id;
  ok((await lineOf(id))[0].up === 9.99, "manager types today's price ($9.99) for a 'price changes often' product");
  ok(!!(await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: p7.oil, qty: 1, price: 1 }])])), "a typed price is refused for a product with a fixed list price");
  await db.query(`update public.order_items set price_override = 8.5 where order_id = $1`, [salesPriced]);
  ok((await lineOf(salesPriced))[0].up === 8.5, "manager re-prices a sales draft");
});
await as(users.sales, async () => {
  await db.query(`update public.order_items set qty = 3 where order_id = $1`, [salesPriced]);
  const l = (await lineOf(salesPriced))[0];
  ok(l.up === 8.5 && l.lt === 25.5, "sales still changes the quantity of a manager-priced line (price kept)", JSON.stringify(l));
});
await db.exec(`update public.app_settings set track_stock = true`);
await as(users.sales, async () => {
  const before = await packagedAt("EO-5W30-1L", "PP-REF");
  await order7("USD", [{ product_id: p7.oil, qty: 1, pack_size: 6 }], true);
  ok((await packagedAt("EO-5W30-1L", "PP-REF")) === before - 6, "with stock tracked, a box of 6 takes 6 bottles out", `${before} -> ${await packagedAt("EO-5W30-1L", "PP-REF")}`);
});
await db.exec(`update public.app_settings set track_stock = false`);

await as(users.sales, async () => {
  const c = (await db.query(`insert into public.customers (name, type, area) values ('QA Area Shop', 'retail', 'Takeo') returning salesperson_id, area`)).rows[0];
  ok(c.salesperson_id === users.sales && c.area === "Takeo", "a customer added by a salesperson is theirs (area kept)", JSON.stringify(c));
  ok(!!(await fails(`insert into public.customers (name, type, salesperson_id) values ('QA Other Shop', 'retail', $1)`, [users.manager])), "a salesperson cannot give a new customer to someone else");
  ok(!!(await fails(`update public.customers set salesperson_id = $1 where name = 'QA Area Shop'`, [users.manager])), "a salesperson cannot hand a customer to someone else");
});
await as(users.owner, async () => {
  await db.query(`update public.customers set salesperson_id = $1 where name = 'QA Area Shop'`, [users.manager]);
  ok((await db.query(`select salesperson_id from public.customers where name = 'QA Area Shop'`)).rows[0].salesperson_id === users.manager, "the owner gives the customer to another salesperson");
  ok(!!(await fails(`update public.customers set salesperson_id = $1 where name = 'QA Area Shop'`, [users.ops])), "only owners, managers and salespeople look after customers");
});
await asAnon(async () => {
  ok(!!(await fails(`select * from public.product_boxes`)), "anonymous cannot read box sizes");
});

// ---------------------------------------------------------------- order numbers without gaps (Phase 8)
console.log("\nORDER NUMBERS");
const counterNow = async () => Number((await db.query(`select last_value from public.doc_counters where name = 'order'`)).rows[0].last_value);
const codeOf = async (id) => (await db.query(`select code from public.orders where id = $1`, [id])).rows[0].code;
{
  const c0 = await counterNow();
  await as(users.sales, async () => {
    const msg = await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: p7.oil, qty: 1 }, { product_id: p7.oil, qty: 1, pack_size: 12 }])]);
    ok(!!msg, "an order refused at its second line (no box of 12) is not saved", msg);
  });
  ok((await counterNow()) === c0, "... and it uses up no number");

  await db.query(`update public.products set active = false where id = $1`, [p7.gear]); // archived a moment before
  await as(users.sales, async () => {
    const msg = await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: p7.gear, qty: 1 }])]);
    ok(/Product is not available/.test(msg || ""), "an order for a product archived a moment before is refused", msg);
  });
  await db.query(`update public.products set active = true where id = $1`, [p7.gear]);
  const gone = (await db.query(`insert into public.customers (name, type, active) values ('QA Gone Shop', 'retail', false) returning id`)).rows[0].id;
  await as(users.sales, async () => {
    ok(!!(await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [gone, JSON.stringify([{ product_id: p7.oil, qty: 1 }])])), "an order for an inactive customer is refused");
  });
  ok((await counterNow()) === c0, "neither refusal uses up a number");

  let next;
  await as(users.sales, async () => { next = (await order7("USD", [{ product_id: p7.oil, qty: 1 }])).rows[0].id; });
  const code = await codeOf(next);
  ok(code === `ORD-${code.slice(4, 8)}-${String(c0 + 1).padStart(5, "0")}`, `the next saved order takes the very next number (${code})`);

  const nos = (await db.query(`select (substring(code from '(\\d+)$'))::bigint as n from public.orders order by 1`)).rows.map((r) => Number(r.n));
  const gaps = nos.filter((n, i) => n !== i + 1);
  ok(gaps.length === 0, `all ${nos.length} orders of this run, cancelled ones included, are numbered 1 to ${nos.length}: no gaps after every refused order above`, `first out of place: ${gaps.slice(0, 5)}`);
}
await as(users.owner, async () => {
  ok(!!(await fails(`select * from public.doc_counters`)), "no login, not even the owner's, can read the order counter");
  ok(!!(await fails(`update public.doc_counters set last_value = 0`)), "... or change it");
});
await asAnon(async () => {
  ok(!!(await fails(`select * from public.doc_counters`)), "anonymous cannot read the order counter");
});
await db.query(`update public.doc_counters set last_value = 99999 where name = 'order'`);
{
  let id;
  await as(users.sales, async () => { id = (await order7("USD", [{ product_id: p7.oil, qty: 1 }])).rows[0].id; });
  const code = await codeOf(id);
  ok(/^ORD-\d{4}-100000$/.test(code), `order 100,000 gets six digits instead of being cut to five (${code})`);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
