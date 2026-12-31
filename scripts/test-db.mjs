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

  -- as on Neon: signed-in users may run auth.uid() where a policy uses it, but have no access to the schema itself
  create schema auth;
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
// Neon's auth.uid() loses the signed-in user on the first request of a connection (20261228200000_signed_in_user.sql).
const stillAsking = (await db.query(`
  select 'function ' || proname as what from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f' and pg_get_functiondef(oid) like '%auth.uid()%'
  union all select 'policy ' || policyname || ' on ' || tablename from pg_policies where schemaname = 'public' and concat(qual, with_check) like '%auth.uid()%'
  union all select 'default ' || table_name || '.' || column_name from information_schema.columns where table_schema = 'public' and column_default like '%auth.uid()%'
  union all select 'view ' || viewname from pg_views where schemaname = 'public' and definition like '%auth.uid()%'`)).rows.map((r) => r.what);
ok(!stillAsking.length, "functions, policies, defaults and views ask current_user_id(), never auth.uid()", stillAsking.join(", "));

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
  sales2: await mkUser("sales2@amo.test", "Bopha Lim"),
  ops: await mkUser("ops@amo.test", "Rithy Phan"),
};
await mkProfile(users.owner, "Chantha Meas", "owner");
await mkProfile(users.manager, "Vannak Sok", "manager");
await mkProfile(users.sales, "Sreymom Kim", "staff_sales", "PP-REF");
await mkProfile(users.sales2, "Bopha Lim", "staff_sales", "PP-REF");
await mkProfile(users.ops, "Rithy Phan", "staff_ops", "PP-REF");
const intruder = await mkUser("signup@example.com", "Self Signup"); // signed up on their own: no profile

const profiles = (await db.query(`select p.full_name, p.role, p.active, f.code as fac from public.profiles p left join public.facilities f on f.id = p.facility_id order by p.created_at`)).rows;
console.log("profiles:", profiles.map((p) => `${p.full_name}:${p.role}:${p.active ? "active" : "INACTIVE"}:${p.fac ?? "-"}`).join(", "));
ok(profiles.length === 5 && !profiles.some((p) => p.full_name === "Self Signup"), "a self sign-up gets no profile");
ok(profiles.find((p) => p.full_name === "Sreymom Kim")?.fac === "PP-REF", "sales tied to PP-REF");
ok(!!(await db.query(`insert into public.profiles (id, full_name, role) values (gen_random_uuid(), 'Ghost', 'manager')`).then(() => false, (e) => e.message)), "a profile needs an existing Neon Auth login (FK)");
ok(!!(await db.query(`insert into public.profiles (id, full_name, role) values ($1, 'No Facility', 'staff_ops')`, [intruder]).then(() => false, (e) => e.message)), "a staff profile needs a facility, also on insert");

// Whose customer is whose (Phase 8b): most of the sales checks below sell to Sreymom's customers.
await db.query(`update public.customers set salesperson_id = $1 where name in ('Angkor Petro Station', 'Brasith Transport', 'Lucky Auto Parts')`, [users.sales]);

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
const round2 = (n) => Math.round(n * 100) / 100;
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
  ok(await count(`select count(*) n from public.customers`) === 4, "sales reads her 3 customers and the walk-in, not the other 2");
  ok(!!(await fails(`insert into public.stock_movements (type, product_id, to_tank_id, facility_id, qty) select 'IN', product_id, id, facility_id, 1 from public.tanks where code = 'PP-D01'`)), "sales cannot insert stock movements");
  ok(!!(await fails(`update public.payments set amount = 1`)), "sales cannot update payments");
  ok(!!(await fails(`delete from public.orders`)), "sales cannot delete orders");
  ok(!!(await fails(`update public.orders set status = 'confirmed'`)), "sales cannot write order status directly");
  ok(!!(await fails(`insert into public.orders (customer_id, facility_id, currency, status) select c.id, f.id, 'KHR', 'confirmed' from public.customers c, public.facilities f where f.code='PP-REF' limit 1`)), "sales cannot insert a confirmed order");
  await db.query(`update public.profiles set role = 'owner' where id = public.current_user_id()`).catch(() => {});
  ok(await count(`select count(*) n from public.profiles where role = 'owner'`) === 0, "sales cannot promote self (no rows changed)");
  ok(!!(await fails(`select public.admin_upsert_profile(public.current_user_id(), 'Sreymom Kim', 'owner')`)), "sales cannot promote self through admin_upsert_profile");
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
  ok(!!(await fails(`select public.admin_upsert_profile(public.current_user_id(), 'Chantha Meas', 'manager')`)), "the last active owner cannot demote themselves");
  ok(await count(`select count(*) n from public.audit_log where table_name = 'profiles' and row_id = $1 and user_id = public.current_user_id()`, [newcomer]) === 2, "profile changes are audited with the owner as author");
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
  ok(await count(`select count(*) n from public.exchange_rates where created_by = public.current_user_id() and khr_per_usd = 4100`) === 1, "manager sets 4,100 riel per dollar (author filled in)");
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
  ok(await count(`select count(*) n from public.audit_log where table_name = 'app_settings' and user_id = public.current_user_id()`) === 1, "the owner changes the default facility (audited)");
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

// ---------------------------------------------------------------- prices by quantity, boxes only (Phase 8b, part A)
console.log("\nPRICES BY QUANTITY");
// Made-up prices in the shape of the owner's list, in dollars per box: [bottles, price, [[from this many boxes, price], ...]].
const BOX_LIST = {
  "P4T-1L": { name: "Premium 4T 10W-40 1L", boxes: [[6, 25, []], [12, 50, []], [24, 100, [[21, 96], [51, 94]]]], totals: { 1: 100, 20: 2000, 21: 2016, 25: 2400, 50: 4800, 51: 4794 } },
  "P4T-08L": { name: "Premium 4T 10W-40 0.8L", boxes: [[6, 21, []], [12, 41, []], [24, 80, [[21, 77], [51, 75]]]], totals: { 1: 80, 20: 1600, 21: 1617, 25: 1925, 50: 3850, 51: 3825 } },
};
const p4t = {}; // sku -> product id
const boxId = async (productId, bottles) => (await db.query(`select id from public.product_boxes where product_id = $1 and bottles = $2`, [productId, bottles])).rows[0].id;
const totalOf = async (orderId) => (await db.query(`select total::float as t from public.order_balances where order_id = $1`, [orderId])).rows[0].t;
await as(users.owner, async () => {
  for (const [sku, p] of Object.entries(BOX_LIST)) {
    p4t[sku] = (await db.query(
      `insert into public.products (sku, name_en, category, unit, sell_price, currency, boxes_only) values ($1, $2, 'Motorcycle', 'unit', 0, 'USD', true) returning id`, [sku, p.name])).rows[0].id;
    for (const [bottles, price, steps] of p.boxes) {
      const id = (await db.query(`insert into public.product_boxes (product_id, bottles, box_price) values ($1, $2, $3) returning id`, [p4t[sku], bottles, price])).rows[0].id;
      for (const [from, stepPrice] of steps) await db.query(`insert into public.product_box_tiers (box_id, min_boxes, box_price) values ($1, $2, $3)`, [id, from, stepPrice]);
    }
  }
  ok(await count(`select count(*) n from public.product_box_tiers`) === 4, "the owner adds two products sold in boxes only, with lower prices from 21 and 51 boxes");
  const box24 = await boxId(p4t["P4T-1L"], 24);
  ok(!!(await fails(`insert into public.product_box_tiers (box_id, min_boxes, box_price) values ($1, 1, 90)`, [box24])), "a lower price from 1 box is refused (that is the box price itself)");
  ok(!!(await fails(`insert into public.product_box_tiers (box_id, min_boxes, box_price) values ($1, 21, 97)`, [box24])), "the same number of boxes twice is refused");
  ok(!!(await fails(`insert into public.product_box_tiers (box_id, min_boxes, box_price) values ($1, 100, 0)`, [box24])), "a lower price of 0 is refused");
  ok(!!(await fails(`delete from public.product_box_tiers`)), "price steps are never deleted (switched off instead)");
  ok(!!(await fails(`update public.products set boxes_only = true where sku = 'DSL'`)), "a product sold by the litre can't be boxes only");
  ok(await count(`select count(*) n from public.audit_log where table_name = 'product_box_tiers' and user_id = public.current_user_id()`) === 4, "price steps are audited");
});

await as(users.sales, async () => {
  ok(await count(`select count(*) n from public.product_box_tiers`) === 4, "sales reads the price steps");
  const box24 = await boxId(p4t["P4T-1L"], 24);
  ok(!!(await fails(`insert into public.product_box_tiers (box_id, min_boxes, box_price) values ($1, 2, 1)`, [box24])), "sales cannot add a price step");
  await db.query(`update public.product_box_tiers set box_price = 1`).catch(() => {});
  ok(await count(`select count(*) n from public.product_box_tiers where box_price = 1`) === 0, "sales cannot change a price step (no rows changed)");

  for (const [sku, p] of Object.entries(BOX_LIST)) {
    const got = {};
    for (const n of Object.keys(p.totals)) got[n] = await totalOf((await order7("USD", [{ product_id: p4t[sku], qty: Number(n), pack_size: 24 }])).rows[0].id);
    ok(JSON.stringify(got) === JSON.stringify(p.totals), `${sku}: ${Object.entries(p.totals).map(([n, t]) => `${n} box${n === "1" ? "" : "es"} $${t.toLocaleString("en-US")}`).join(", ")}`, JSON.stringify(got));
    const small = (await order7("USD", [{ product_id: p4t[sku], qty: 1, pack_size: 6 }, { product_id: p4t[sku], qty: 1, pack_size: 12 }])).rows[0].id;
    const ups = (await lineOf(small)).map((l) => l.up).sort((a, b) => a - b);
    ok(ups[0] === p.boxes[0][1] && ups[1] === p.boxes[1][1], `${sku}: a box of 6 is $${p.boxes[0][1]}, a box of 12 is $${p.boxes[1][1]}, both on one order`, JSON.stringify(ups));
  }

  const single = await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: p4t["P4T-1L"], qty: 1 }])]);
  ok(/sold in boxes only/.test(single || ""), "a single bottle of a boxes-only product is refused", single);
  const free = (await order7("USD", [{ product_id: p4t["P4T-1L"], qty: 25, pack_size: 24 }, { product_id: p4t["P4T-1L"], qty: 1, is_sample: true }], true)).rows[0].id;
  const fb = (await db.query(`select total::float t, units::float u, boxes::float bx, samples::float s, status from public.order_balances where order_id = $1`, [free])).rows[0];
  ok(fb.t === 2400 && fb.u === 600 && fb.bx === 25 && fb.s === 1 && fb.status === "confirmed", "25 boxes and one free bottle: $2,400, 600 bottles sold, 25 boxes, 1 sample, confirmed", JSON.stringify(fb));

  const riel = (await order7("KHR", [{ product_id: p4t["P4T-1L"], qty: 25, pack_size: 24 }])).rows[0].id;
  const rl = (await lineOf(riel))[0];
  ok(rl.up === 384000 && rl.lt === 9600000, "on a riel order the lower price converts at the order's rate ($96 x 4,000 = 384,000 riel a box)", JSON.stringify(rl));

  const twice = await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: p4t["P4T-1L"], qty: 15, pack_size: 24 }, { product_id: p4t["P4T-1L"], qty: 10, pack_size: 24 }])]);
  ok(/already on this order in boxes of 24/.test(twice || ""), "the same box twice on one order is refused, so the step always sees all the boxes", twice);
  const apart = (await order7("USD", [{ product_id: p4t["P4T-1L"], qty: 20, pack_size: 24 }, { product_id: p4t["P4T-1L"], qty: 1, pack_size: 24, is_sample: true }, { product_id: p4t["P4T-08L"], qty: 20, pack_size: 24 }])).rows[0].id;
  ok((await totalOf(apart)) === 2000 + 1600, "a free box and another product don't count towards the lower price (20 + 20 boxes: $2,000 + $1,600)", String(await totalOf(apart)));

  const draft = (await order7("USD", [{ product_id: p4t["P4T-1L"], qty: 20, pack_size: 24 }])).rows[0].id;
  const setQty = async (n) => { await db.query(`update public.order_items set qty = $2 where order_id = $1`, [draft, n]); return totalOf(draft); };
  const [t21, t51, t20] = [await setQty(21), await setQty(51), await setQty(20)];
  ok(t21 === 2016 && t51 === 4794 && t20 === 2000, "changing the number of boxes on a draft re-prices the line, both ways", JSON.stringify([t21, t51, t20]));
});

await as(users.owner, async () => {
  const before = (await db.query(`select i.id, i.unit_price::float up from public.order_items i where i.product_id = $1 order by i.id`, [p4t["P4T-1L"]])).rows;
  const box24 = await boxId(p4t["P4T-1L"], 24);
  await db.query(`update public.product_box_tiers set box_price = 97 where box_id = $1 and min_boxes = 21`, [box24]);
  await db.query(`update public.product_box_tiers set active = false where box_id = $1 and min_boxes = 51`, [box24]);
  ok((await totalOf((await order7("USD", [{ product_id: p4t["P4T-1L"], qty: 51, pack_size: 24 }])).rows[0].id)) === 4947, "the owner changes one step and switches the other off: 51 boxes now cost 51 x $97");
  const after = (await db.query(`select i.id, i.unit_price::float up from public.order_items i where i.id = any($1) order by i.id`, [before.map((r) => r.id)])).rows;
  ok(JSON.stringify(after) === JSON.stringify(before), `the ${before.length} lines already on orders keep their prices`);
  await db.query(`update public.product_box_tiers set box_price = 96 where box_id = $1 and min_boxes = 21`, [box24]);
  await db.query(`update public.product_box_tiers set active = true where box_id = $1 and min_boxes = 51`, [box24]);

  await db.query(`insert into public.product_boxes (product_id, bottles, box_price) values ($1, 8, null)`, [p4t["P4T-1L"]]);
  const none = await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: p4t["P4T-1L"], qty: 1, pack_size: 8 }])]);
  ok(/no price for a box of 8/.test(none || ""), "a boxes-only product with no price for that box is refused, never sold at $0", none);

  // a normal product (single bottles at $7.50): its box of 6 has no price of its own, but gets a lower price from 10 boxes
  await db.query(`insert into public.product_box_tiers (box_id, min_boxes, box_price) values ($1, 10, 40)`, [await boxId(p7.oil, 6)]);
  const at = async (n) => totalOf((await order7("USD", [{ product_id: p7.oil, qty: n, pack_size: 6 }])).rows[0].id);
  const [nine, ten] = [await at(9), await at(10)];
  ok(nine === 405 && ten === 400, "a box without its own price costs its bottles (9 x $45) until the step is reached (10 x $40)", JSON.stringify([nine, ten]));

  // a typed price beats the steps, and stays apart from the boxes at the list price
  await db.query(`insert into public.product_boxes (product_id, bottles, box_price) values ($1, 12, 70)`, [p7.gear]);
  await db.query(`insert into public.product_box_tiers (box_id, min_boxes, box_price) values ($1, 5, 60)`, [await boxId(p7.gear, 12)]);
  const typed = (await order7("USD", [{ product_id: p7.gear, qty: 5, pack_size: 12, price: 66 }, { product_id: p7.gear, qty: 5, pack_size: 12 }])).rows[0].id;
  ok((await totalOf(typed)) === 5 * 66 + 5 * 60, "a typed price beats the steps, next to boxes at the list price", String(await totalOf(typed)));
});
await asAnon(async () => {
  ok(!!(await fails(`select * from public.product_box_tiers`)), "anonymous cannot read the price steps");
});

// ---------------------------------------------------------------- whose customer is it (Phase 8b, part B)
console.log("\nWHOSE CUSTOMER");
{
  const [A, B] = [users.sales, users.sales2]; // Sreymom and Bopha, both sales staff at PP-REF
  const who = async (orderId) => // who an order counts for, straight from the table (no RLS)
    (await db.query(`select string_agg(p.full_name, ' + ' order by p.full_name) || case when bool_or(s.shared) then ' (shared)' else '' end as w
                       from public.order_salespeople s join public.profiles p on p.id = s.salesperson_id where s.order_id = $1`, [orderId])).rows[0].w;
  const newOrder = (customerId, confirm = false) =>
    db.query(`select public.create_order($1, null, 'USD', $2::jsonb, 0, null, $3) as id`, [customerId, JSON.stringify([{ product_id: p7.oil, qty: 1 }]), confirm]).then((r) => r.rows[0].id);
  const sees = async (id) => ({
    customer: await count(`select count(*) n from public.customers where id = $1`, [id]),
    orders: await count(`select count(*) n from public.orders where customer_id = $1`, [id]),
    balances: await count(`select count(*) n from public.order_balances where customer_id = $1 and customer_name is not null`, [id]),
    lines: await count(`select count(*) n from public.order_items i join public.orders o on o.id = i.order_id where o.customer_id = $1`, [id]),
    payments: await count(`select count(*) n from public.payments p join public.orders o on o.id = p.order_id where o.customer_id = $1`, [id]),
  });
  const same = (got, want) => JSON.stringify(got) === JSON.stringify(want);

  const all = await count(`select count(*) n from public.orders where status in ('confirmed', 'delivered')`);
  ok(await count(`select count(distinct o.id) n from public.orders o join public.order_salespeople s on s.order_id = o.id where o.status in ('confirmed', 'delivered')`) === all, `all ${all} confirmed orders so far say whose sale they were (the demo history too)`);

  // ---- Bopha's own customer
  let shop, draftB, soldB;
  await as(B, async () => {
    shop = (await db.query(`insert into public.customers (name, type, phone, address, map_url) values ('QA Bopha Shop', 'retail', '+855 12 777 888', 'Street 271, Phnom Penh', 'https://maps.app.goo.gl/AbC123') returning id`)).rows[0].id;
    draftB = await newOrder(shop);
    soldB = await newOrder(shop, true);
    await db.query(`select public.record_payment($1, 1, 'cash')`, [soldB]);
    const s = await sees(shop);
    ok(same(s, { customer: 1, orders: 2, balances: 2, lines: 2, payments: 1 }), "Bopha adds a customer with an address and a map link, and sees it with its orders, lines and payments", JSON.stringify(s));
  });
  ok((await who(soldB)) === "Bopha Lim", "a sale to her own customer counts for her alone", await who(soldB));
  await as(A, async () => {
    const s = await sees(shop);
    ok(same(s, { customer: 0, orders: 0, balances: 0, lines: 0, payments: 0 }), "Sreymom sees nothing of it: no customer, orders, lines or payments", JSON.stringify(s));
    ok(!!(await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [shop, JSON.stringify([{ product_id: p7.oil, qty: 1 }])])), "... can't sell to it");
    ok(/not allowed to confirm/.test((await fails(`select public.confirm_order($1)`, [draftB])) || ""), "... can't confirm its draft");
    ok(/not allowed to cancel/.test((await fails(`select public.cancel_order($1, 'mine now')`, [draftB])) || ""), "... can't cancel its draft");
    ok(/not allowed to update/.test((await fails(`select public.mark_order_delivered($1)`, [soldB])) || ""), "... can't mark its order delivered");
    ok(!!(await fails(`select public.record_payment($1, 1, 'cash')`, [soldB])), "... can't record a payment on it");
    const phone = (await db.query(`select * from public.customer_phone_owner('012 777 888')`)).rows;
    ok(same(phone, [{ salesperson: "Bopha Lim" }]), "typing its phone number (012 for +855 12) tells her it is Bopha's customer, and nothing else", JSON.stringify(phone));
    ok((await db.query(`select * from public.customer_phone_owner('099 000 000')`)).rows.length === 0 && (await db.query(`select * from public.customer_phone_owner('12')`)).rows.length === 0, "an unknown or too short number says nothing");
  });
  await as(users.manager, async () => {
    const s = await sees(shop);
    ok(same(s, { customer: 1, orders: 2, balances: 2, lines: 2, payments: 1 }), "the manager still sees everyone's customers and orders", JSON.stringify(s));
  });

  // ---- shared by Bopha with Sreymom
  await as(A, async () => {
    ok(/only share your own/.test((await fails(`select public.save_customer_shares($1, array[$2]::uuid[])`, [shop, A])) || ""), "Sreymom can't add herself to Bopha's customer");
  });
  await as(B, async () => {
    ok(!!(await fails(`insert into public.customer_shares (customer_id, salesperson_id) values ($1, $2)`, [shop, A])), "nobody writes the list of shares directly");
    ok(/active salesperson/.test((await fails(`select public.save_customer_shares($1, array[$2]::uuid[])`, [shop, users.owner])) || ""), "Bopha can't add the owner");
    ok(/active salesperson/.test((await fails(`select public.save_customer_shares($1, array[$2]::uuid[])`, [shop, users.ops])) || ""), "... or someone who doesn't sell");
    await db.query(`select public.save_customer_shares($1, array[$2]::uuid[])`, [shop, A]);
  });
  let soldA;
  await as(A, async () => {
    const s = await sees(shop);
    ok(same(s, { customer: 1, orders: 2, balances: 2, lines: 2, payments: 1 }), "shared: Sreymom now sees it with its earlier orders", JSON.stringify(s));
    soldA = await newOrder(shop, true);
    await db.query(`select public.confirm_order($1)`, [draftB]);
    await db.query(`select public.mark_order_delivered($1)`, [soldB]);
    await db.query(`select public.record_payment($1, 1, 'cash')`, [soldA]);
    ok((await db.query(`select status from public.orders where id = $1`, [soldB])).rows[0].status === "delivered", "... sells to it, confirms Bopha's draft, marks delivered and records payments");
    await db.query(`update public.customers set phone = '012 777 999' where id = $1`, [shop]);
    ok((await db.query(`select phone from public.customers where id = $1`, [shop])).rows[0].phone === "012 777 999", "... and corrects its phone number");
    ok(/give a customer/.test((await fails(`update public.customers set salesperson_id = $2 where id = $1`, [shop, A])) || ""), "... but can't make it her own");
    ok(!!(await fails(`select public.save_customer_shares($1, '{}')`, [shop])), "... or change who it is shared with");
    ok(await count(`select count(*) n from public.customer_shares`) === 1 && await count(`select count(*) n from public.order_salespeople`) === await count(`select count(*) n from public.order_salespeople where salesperson_id = public.current_user_id()`), "... and reads the shares of her customers and her own sales only");
  });
  ok((await who(soldA)) === "Bopha Lim + Sreymom Kim (shared)" && (await who(draftB)) === "Bopha Lim + Sreymom Kim (shared)", "orders confirmed while it is shared count for both, whoever made them", await who(soldA));
  ok((await who(soldB)) === "Bopha Lim", "the order confirmed before that still counts for Bopha alone");
  await as(B, async () => {
    ok(/take someone off/.test((await fails(`select public.save_customer_shares($1, '{}')`, [shop])) || ""), "Bopha can't take Sreymom off again: only the owner or a manager can");
  });

  // ---- the owner decides
  await as(users.owner, async () => {
    await db.query(`select public.save_customer_shares($1, array[$2, $3]::uuid[])`, [shop, A, users.owner]);
    ok((await db.query(`select count(*)::int n from public.customer_shares where customer_id = $1 and active`, [shop])).rows[0].n === 2, "the owner adds herself to a shared customer");
    await db.query(`select public.save_customer_shares($1, '{}')`, [shop]);
    ok(await count(`select count(*) n from public.customer_shares where customer_id = $1`, [shop]) === 2 && await count(`select count(*) n from public.customer_shares where customer_id = $1 and active`, [shop]) === 0, "... and takes everyone off (switched off, never deleted)");
  });
  await as(A, async () => {
    ok((await sees(shop)).orders === 0, "taken off: Sreymom no longer sees it, not even the order she made");
  });
  await as(users.owner, async () => {
    await db.query(`update public.customers set salesperson_id = $2 where id = $1`, [shop, A]);
  });
  await as(B, async () => { ok((await sees(shop)).customer === 0 && (await sees(shop)).orders === 0, "the owner gives the customer to Sreymom: Bopha no longer sees it or its orders"); });
  await as(A, async () => { ok((await sees(shop)).orders === 3, "... Sreymom sees all its orders"); });
  ok((await who(soldB)) === "Bopha Lim" && (await who(soldA)) === "Bopha Lim + Sreymom Kim (shared)", "whose sale the old orders were does not change");

  // ---- the walk-in customer is for everyone
  const walkIn = (await db.query(`select id from public.customers where for_everyone`)).rows;
  ok(walkIn.length === 1, "the walk-in customer is the only one for everyone");
  let walkB, walkDraftB;
  await as(B, async () => { walkB = await newOrder(walkIn[0].id, true); walkDraftB = await newOrder(walkIn[0].id); });
  await as(A, async () => {
    const mine = await newOrder(walkIn[0].id, true);
    ok((await count(`select count(*) n from public.orders where id = $1`, [mine])) === 1 && (await count(`select count(*) n from public.orders where id = any($1)`, [[walkB, walkDraftB]])) === 0, "both sell to the walk-in customer, each sees only the walk-in orders they made");
    ok(!!(await fails(`select public.confirm_order($1)`, [walkDraftB])), "... and can't confirm the other's");
    ok((await db.query(`update public.customers set phone = '1' where for_everyone returning id`)).rows.length === 0, "sales can't edit the walk-in customer (no rows changed)");
    ok(/open a customer to everyone/.test((await fails(`insert into public.customers (name, type, for_everyone) values ('QA Everyone', 'retail', true)`)) || ""), "sales can't add a customer for everyone");
    ok(/open a customer to everyone/.test((await fails(`update public.customers set for_everyone = true where name = 'Angkor Petro Station'`)) || ""), "... or open their own to everyone");
  });
  ok((await who(walkB)) === "Bopha Lim", "a walk-in sale counts for whoever made it", await who(walkB));

  // ---- for everyone and nobody
  await as(users.owner, async () => {
    const id = (await db.query(`insert into public.customers (name, type, salesperson_id, for_everyone) values ('QA Counter', 'retail', $1, true) returning id, salesperson_id`, [A])).rows[0];
    ok(id.salesperson_id === null, "a customer for everyone is nobody's own");
    ok(/already for everyone/.test((await fails(`select public.save_customer_shares($1, array[$2]::uuid[])`, [id.id, B])) || ""), "... and needs no sharing");
    const nobody = (await db.query(`insert into public.customers (name, type, phone) values ('QA Nobody', 'retail', '011 222 333') returning id`)).rows[0].id;
    ok((await who(await newOrder(nobody, true))) === "Chantha Meas", "a sale to a customer without a salesperson counts for whoever made it (the owner)");
  });
  await as(A, async () => {
    ok(same((await db.query(`select * from public.customer_phone_owner('+85511222333')`)).rows, [{ salesperson: null }]), "a phone number of a customer without a salesperson: already a customer, no name");
    ok(await count(`select count(*) n from public.customers where name = 'QA Nobody'`) === 0, "... which sales can't see");
  });

  // ---- someone leaves
  await as(users.owner, async () => { await db.query(`select public.save_customer_shares($1, array[$2]::uuid[])`, [shop, B]); });
  await db.query(`update public.profiles set active = false where id = $1`, [A]);
  await as(B, async () => {
    const id = await newOrder(shop, true);
    ok((await who(id)) === "Bopha Lim", "when Sreymom has left, a sale to her shared customer counts for the ones who stay", await who(id));
  });
  await db.query(`update public.profiles set active = true where id = $1`, [A]);

  // ---- addresses: Google Maps links only
  await as(A, async () => {
    const link = (url) => fails(`update public.customers set map_url = $1 where name = 'Angkor Petro Station'`, [url]);
    const good = ["https://maps.app.goo.gl/AbC123", "https://goo.gl/maps/xyz", "https://www.google.com/maps/search/?api=1&query=11.55,104.91", "https://www.google.com.kh/maps/place/Phsar+Thmei", "https://maps.google.com/?q=11.55,104.91", null];
    const bad = ["javascript:alert(1)", "http://www.google.com/maps", "https://google.evil.com/maps", "https://evil.com/?https://maps.app.goo.gl/x", "https://www.google.com/search?q=x", "https://maps.app.goo.gl.evil.com/x", "https://maps.app.goo.gl/a b"];
    const refused = [], accepted = [];
    for (const u of good) if (await link(u)) refused.push(u);
    for (const u of bad) if (!(await link(u))) accepted.push(u);
    ok(!refused.length && !accepted.length, `${good.length - 1} kinds of Google Maps link are accepted, ${bad.length} others refused`, JSON.stringify({ refused, accepted }));
  });

  // ---- names for sales staff; nothing for the others
  await as(A, async () => {
    const names = (await db.query(`select full_name, role from public.salespeople_names()`)).rows.map((r) => `${r.full_name}:${r.role}`).join(", ");
    ok(names === "Bopha Lim:staff_sales, Chantha Meas:owner, Sreymom Kim:staff_sales, Vannak Sok:manager", "sales reads the names of the people who sell (not ops, not people who left)", names);
    ok(await count(`select count(*) n from public.profiles`) === 1, "... still no other profile");
    for (const fn of [`public.sale_belongs_to(gen_random_uuid(), public.current_user_id())`, `public.sales_may_use_order(gen_random_uuid(), public.current_user_id(), gen_random_uuid())`, `public.phone_key('1')`]) ok(!!(await fails(`select ${fn}`)), `internal ${fn.split("(")[0].slice(7)}() not callable`);
    ok(!!(await fails(`insert into public.order_salespeople (order_id, salesperson_id, shared) values ($1, public.current_user_id(), false)`, [soldB])), "nobody writes whose sale it was directly");
  });
  await as(users.ops, async () => {
    ok((await db.query(`select * from public.salespeople_names()`)).rows.length === 0 && (await db.query(`select * from public.customer_phone_owner('012 345 678')`)).rows.length === 0, "ops gets no names and no phone numbers");
    ok(await count(`select count(*) n from public.customer_shares`) === 0 && await count(`select count(*) n from public.order_salespeople`) === 0, "... no shares and no sales");
    ok(await count(`select count(*) n from public.orders`) > 0, "... and still sees the facility's orders");
  });
  await asAnon(async () => {
    ok(!!(await fails(`select * from public.customer_shares`)) && !!(await fails(`select * from public.order_salespeople`)), "anonymous reads neither table");
    ok(!!(await fails(`select * from public.customer_phone_owner('012 345 678')`)) && !!(await fails(`select * from public.salespeople_names()`)) && !!(await fails(`select public.my_customer_ids()`)), "anonymous calls none of the new functions");
  });
}

// ---------------------------------------------------------------- the phone number comes first (Phase 8d)
console.log("\nPHONE FIRST");
{
  const [A, B] = [users.sales, users.sales2];
  const add = async (cols) => {
    const k = Object.keys(cols);
    return (await db.query(`insert into public.customers (${k.join(", ")}) values (${k.map((_, i) => `$${i + 1}`).join(", ")}) returning id, name, phone, phone2`, Object.values(cols))).rows[0];
  };
  const change = async (id, cols) => {
    const k = Object.keys(cols);
    return (await db.query(`update public.customers set ${k.map((c, i) => `${c} = $${i + 2}`).join(", ")} where id = $1 returning name, phone, phone2`, [id, ...Object.values(cols)])).rows[0];
  };
  const is = (c, name, phone, phone2 = null) => c.name === name && c.phone === phone && c.phone2 === phone2;
  let shop;
  await as(A, async () => {
    shop = await add({ phone: " 012 900 100 ", type: "retail" });
    ok(is(shop, "012 900 100", "012 900 100"), "a customer with only a phone number: the number stands in for the name", JSON.stringify(shop));
    const order = (await db.query(`select public.create_order($1, null, 'USD', $2::jsonb, 0, null, true) as id`, [shop.id, JSON.stringify([{ product_id: p7.oil, qty: 1 }])])).rows[0].id;
    ok((await db.query(`select customer_name from public.order_balances where order_id = $1`, [order])).rows[0].customer_name === "012 900 100", "... also on its orders");
    let c = await change(shop.id, { phone: "012 900 101" });
    ok(is(c, "012 900 101", "012 900 101"), "a corrected number: the name follows it", JSON.stringify(c));
    c = await change(shop.id, { name: "", phone: "012 900 102", phone2: "098 900 102" });
    ok(is(c, "012 900 102", "012 900 102", "098 900 102"), "saved from the form with an empty name and a second number: still the first number", JSON.stringify(c));
    c = await change(shop.id, { name: "QA Dara Garage" });
    c = await change(shop.id, { phone: "012 900 103" });
    ok(is(c, "QA Dara Garage", "012 900 103", "098 900 102"), "a real name stays when the number changes", JSON.stringify(c));
    c = await change(shop.id, { name: null });
    ok(is(c, "012 900 103", "012 900 103", "098 900 102"), "the name taken away: the number again", JSON.stringify(c));
    c = await change(shop.id, { phone: "" });
    ok(is(c, "098 900 102", "098 900 102"), "the first number taken away: the second becomes the first", JSON.stringify(c));
    ok(/phone number or a name/.test((await fails(`update public.customers set phone = null where id = $1`, [shop.id])) || ""), "neither a number nor a name is refused");
    ok(/phone number or a name/.test((await fails(`insert into public.customers (name, phone, type) values ('  ', '', 'retail')`)) || ""), "... for a new customer too");
    const named = await add({ name: "QA No Phone", type: "retail" });
    ok(is(named, "QA No Phone", null), "a name without a number is fine");
    await change(shop.id, { name: "QA Dara Garage", phone: "012 900 103", phone2: "+855 98 900 102" });
  });
  await as(B, async () => {
    const who = async (phone) => (await db.query(`select * from public.customer_phone_owner($1)`, [phone])).rows.map((r) => r.salesperson).join();
    ok((await who("012 900 103")) === "Sreymom Kim" && (await who("098 900 102")) === "Sreymom Kim" && (await who("098 900 103")) === "", "both numbers tell a colleague whose customer it is");
  });
  // ---- the photo: a place in the customer's own folder, nothing else
  await as(A, async () => {
    const angkor = (await db.query(`select id from public.customers where name = 'Angkor Petro Station'`)).rows[0].id;
    const file = "0123456789abcdef0123456789abcdef.jpg";
    const set = (id, key) => fails(`update public.customers set photo = $2 where id = $1`, [id, key]);
    ok((await set(shop.id, `customers/${shop.id}/${file}`)) === false && (await set(shop.id, null)) === false, "a photo in the customer's own folder is saved, and can be taken away");
    const accepted = [];
    for (const key of [`customers/${angkor}/${file}`, file, `https://example.com/customers/${shop.id}/${file}`, `customers/${shop.id}/../${angkor}/${file}`, `customers/${shop.id}/${file}.exe`, `customers/${shop.id}/short.jpg`]) if (!(await set(shop.id, key))) accepted.push(key);
    ok(!accepted.length, "another customer's folder, a web address or another kind of file is refused", accepted.join(", "));
    ok(!!(await fails(`insert into public.customers (name, type, photo) values ('QA Photo', 'retail', 'x')`)), "a new customer starts without one");
  });
}

// ---------------------------------------------------------------- the owner's own customers (Phase 8d)
console.log("\nTHE OWNER'S CUSTOMERS");
{
  const [O, M, A] = [users.owner, users.manager, users.sales];
  const oil = (qty = 1) => JSON.stringify([{ product_id: p7.oil, qty }]);
  const seen = async (id) =>
    (await db.query(`
      select (select count(*) from public.customers where id = $1)::int as customer,
             (select count(*) from public.orders where customer_id = $1)::int as orders,
             (select count(*) from public.order_balances where customer_id = $1)::int as balances,
             (select count(*) from public.order_items i join public.orders o on o.id = i.order_id where o.customer_id = $1)::int as lines,
             (select count(*) from public.customer_shares where customer_id = $1)::int as shares`, [id])).rows.map((r) => Object.values(r).join())[0];
  const rowsOf = async (table, ids) => count(`select count(*) n from public.${table} where order_id = any($1)`, [ids]); // by id, without going through orders
  const others = await count(`select count(*) n from public.customers c where not exists (select 1 from public.profiles p where p.id = c.salesperson_id and p.role = 'owner')`);

  let depot, draft, sold, payment;
  await as(O, async () => {
    depot = (await db.query(`insert into public.customers (name, type, phone, salesperson_id) values ('QA Owner Depot', 'reseller', '012 555 001', public.current_user_id()) returning id`)).rows[0].id;
    // at PP-REF, where Sreymom works: sales staff see their own facility's orders
    draft = (await db.query(`select public.create_order($1, $3, 'USD', $2::jsonb) as id`, [depot, oil(), ppRef])).rows[0].id;
    sold = (await db.query(`select public.create_order($1, $3, 'USD', $2::jsonb, 0, null, true) as id`, [depot, oil(4), ppRef])).rows[0].id;
    payment = (await db.query(`select public.record_payment($1, 5, 'cash') as id`, [sold])).rows[0].id;
    await db.query(`select public.save_customer_shares($1, array[$2]::uuid[])`, [depot, A]);
    ok((await seen(depot)) === "1,2,2,2,1", "the owner adds a customer of her own, sells to it and shares it with Sreymom", await seen(depot));
  });
  await as(A, async () => { ok((await seen(depot)) === "1,2,2,2,1", "Sreymom sees it, because it is shared with her", await seen(depot)); });

  const refusedFor = async (what) => {
    const did = [];
    for (const [name, [sql, params]] of Object.entries(what)) {
      const before = JSON.stringify((await db.query(`select status, notes from public.orders where id = any($1) order by id`, [[draft, sold]])).rows);
      const msg = await fails(sql, params);
      if (!msg && before === JSON.stringify((await db.query(`select status, notes from public.orders where id = any($1) order by id`, [[draft, sold]])).rows) && !/^select/.test(sql) && !(await db.query(sql.includes("returning") ? sql : `${sql} returning 1`, params)).rows.length) continue; // no rows changed: also refused
      if (!msg) did.push(name);
    }
    return did;
  };
  const attempts = {
    "sell to it": [`select public.create_order($1, null, 'USD', $2::jsonb)`, [depot, oil()]],
    "confirm its draft": [`select public.confirm_order($1)`, [draft]],
    "cancel its draft": [`select public.cancel_order($1, 'not mine')`, [draft]],
    "mark its order delivered": [`select public.mark_order_delivered($1)`, [sold]],
    "record a payment on it": [`select public.record_payment($1, 1, 'cash')`, [sold]],
    "void its payment": [`select public.void_payment($1, 'not mine')`, [payment]],
    "change its lines": [`update public.order_items set qty = 9 where order_id = $1`, [draft]],
    "change its order": [`update public.orders set discount = 1 where id = $1`, [draft]],
    "edit the customer": [`update public.customers set notes = 'seen' where id = $1`, [depot]],
    "take the customer": [`update public.customers set salesperson_id = $2 where id = $1`, [depot, M]],
    "add an order without reading it back": [`insert into public.orders (customer_id, facility_id, currency) values ($1, $2, 'USD')`, [depot, ppRef]],
    "share it with themself": [`select public.save_customer_shares($1, array[$2]::uuid[])`, [depot, M]],
  };
  await as(M, async () => {
    ok((await seen(depot)) === "0,0,0,0,0", "the manager sees nothing of it: no customer, orders, totals, lines, or who shares it", await seen(depot));
    ok((await rowsOf("payments", [sold])) === 0 && (await rowsOf("order_salespeople", [sold])) === 0 && (await rowsOf("order_items", [draft, sold])) === 0, "... not its payments either, or whose sale it was, when asked for by number");
    ok((await count(`select count(*) n from public.customers`)) === others, `... and still sees the other ${others} customers`);
    ok((await count(`select count(*) n from public.audit_log where table_name in ('customers', 'customer_shares', 'orders', 'order_items', 'order_salespeople', 'payments')`)) === 0 && (await count(`select count(*) n from public.audit_log where table_name = 'products'`)) > 0, "the history of customers, orders and payments is closed too; the rest of it isn't");
    const did = await refusedFor(attempts);
    ok(!did.length, `the manager can't ${Object.keys(attempts).join(", ")}`, did.join(", "));
    // A change without a filter reads nothing, so only the rule for changes itself stands in the way.
    await db.exec("begin");
    await db.query(`update public.customers set notes = 'by the manager'`);
    await db.query(`update public.orders set notes = 'by the manager'`);
    await db.exec("reset role");
    const touched = await count(`select (select count(*) from public.customers c join public.profiles p on p.id = c.salesperson_id where p.role = 'owner' and c.notes = 'by the manager') + (select count(*) from public.orders where customer_id = $1 and notes = 'by the manager') as n`, [depot]);
    const rest = await count(`select count(*) n from public.customers where notes = 'by the manager'`);
    await db.exec("rollback");
    ok(touched === 0 && rest === others, "changing \"all\" customers and orders at once leaves the owner's alone", JSON.stringify([touched, rest]));
    ok(JSON.stringify((await db.query(`select * from public.customer_phone_owner('012 555 001')`)).rows) === '[{"salesperson":"Chantha Meas"}]', "typing its phone number says it is the owner's, and nothing else");
    ok(/Only the owner/.test((await fails(`insert into public.customers (name, type, salesperson_id) values ('QA For Her', 'retail', $1)`, [O])) || "") && /Only the owner/.test((await fails(`update public.customers set salesperson_id = $1 where name = 'Angkor Petro Station'`, [O])) || ""), "the manager can't give the owner a customer, new or existing");
    const own = (await db.query(`insert into public.customers (name, type, salesperson_id) values ('QA Manager Shop', 'retail', $1) returning id`, [M])).rows[0].id;
    await db.query(`update public.customers set salesperson_id = $2 where id = $1`, [own, A]);
    ok((await seen(own)) === "1,0,0,0,0", "... but still gives one to a salesperson, and sees it");
    ok(!!(await fails(`select public.kept_from_manager($1)`, [depot])), "internal kept_from_manager() not callable");
    ok((await db.query(`update public.app_settings set managers_see_owner_customers = true returning id`)).rows.length === 0, "the manager can't switch the setting on (no rows changed)");
  });
  ok((await db.query(`select status from public.orders where id = $1`, [draft])).rows[0].status === "draft" && (await db.query(`select voided_at from public.payments where id = $1`, [payment])).rows[0].voided_at === null, "after all those tries the draft is still a draft and the payment stands");

  // ---- shared with the manager
  await as(O, () => db.query(`select public.save_customer_shares($1, array[$2, $3]::uuid[])`, [depot, A, M]));
  await as(M, async () => {
    ok((await seen(depot)) === "1,2,2,2,2" && (await rowsOf("payments", [sold])) === 1, "shared with the manager by the owner: visible, with its orders and payments", await seen(depot));
    await db.query(`select public.confirm_order($1)`, [draft]);
    await db.query(`update public.customers set notes = 'call first', salesperson_id = $2, for_everyone = false where id = $1`, [depot, O]);
    await db.query(`select public.save_customer_shares($1, array[$2, $3]::uuid[])`, [depot, M, A]);
    ok((await db.query(`select notes from public.customers where id = $1`, [depot])).rows[0].notes === "call first", "... confirms its draft and saves the form with the same people on it");
    const no = [await fails(`update public.customers set salesperson_id = $2 where id = $1`, [depot, M]), await fails(`update public.customers set for_everyone = true where id = $1`, [depot]), await fails(`select public.save_customer_shares($1, array[$2]::uuid[])`, [depot, M]), await fails(`select public.save_customer_shares($1, array[$2, $3, $4]::uuid[])`, [depot, A, M, users.sales2])];
    ok(no.every((msg) => /Only the owner can decide/.test(msg || "")), "... but can't take it, open it to everyone, take someone off or add someone", JSON.stringify(no));
  });
  await as(O, () => db.query(`select public.save_customer_shares($1, '{}')`, [depot]));
  await as(M, async () => { ok((await seen(depot)) === "0,0,0,0,0", "taken off again: gone, with the order the manager confirmed"); });

  // ---- the owner changes her mind
  await as(O, () => db.query(`update public.app_settings set managers_see_owner_customers = true`));
  await as(M, async () => {
    ok((await seen(depot)) === "1,2,2,2,2" && (await count(`select count(*) n from public.audit_log where table_name = 'orders'`)) > 0, "the owner switches the setting on: the manager sees her customers, their orders and the history, as before", await seen(depot));
    await db.query(`select public.save_customer_shares($1, array[$2]::uuid[])`, [depot, A]);
    await db.query(`update public.customers set salesperson_id = $2 where id = $1`, [depot, M]);
    await db.query(`update public.customers set salesperson_id = $2 where id = $1`, [depot, O]);
    ok(true, "... and decides whose they are again");
  });
  await as(A, async () => { ok((await db.query(`update public.app_settings set managers_see_owner_customers = false returning id`)).rows.length === 0, "sales can't change the setting"); });
  await as(O, () => db.query(`update public.app_settings set managers_see_owner_customers = false`));
  await as(M, async () => { ok((await seen(depot)) === "0,0,0,0,0", "switched off: hidden again"); });
  await as(users.sales2, async () => { ok((await db.query(`select * from public.owner_ids()`)).rows.length === 0, "owner_ids() answers managers only"); });
  await asAnon(async () => { ok(!!(await fails(`select public.managers_see_owner_customers()`)) && !!(await fails(`select * from public.owner_ids()`)), "anonymous calls neither new function"); });
}

// ---------------------------------------------------------------- the owner's own price (Phase 8d)
console.log("\nHER OWN PRICE");
{
  const P1L = p4t["P4T-1L"]; // boxes only: $100 a box of 24, $96 from 21, $94 from 51 (made up)
  const first = async (id) => (await db.query(`select unit_price::float as up, line_total::float as lt, price_override::float as own, pack_size as pack, qty::float as qty from public.order_items where order_id = $1`, [id])).rows[0];
  let draft;
  await as(users.owner, async () => {
    const bulk = await first((await order7("USD", [{ product_id: P1L, qty: 60, pack_size: 24, price: 88.5 }], true)).rows[0].id);
    ok(bulk.up === 88.5 && bulk.lt === 5310, "the owner sells 60 boxes at her own $88.50 instead of the list's $94", JSON.stringify(bulk));
    const mixed = (await order7("USD", [{ product_id: P1L, qty: 1, pack_size: 24, price: 120 }, { product_id: p7.oil, qty: 3, price: 7 }, { product_id: P1L, qty: 21, pack_size: 24 }])).rows[0].id;
    ok((await totalOf(mixed)) === 120 + 21 + 2016, "above the list price too, on a single bottle, and next to boxes at the list price (21 x $96)", String(await totalOf(mixed)));
    const riel = await first((await order7("KHR", [{ product_id: P1L, qty: 2, pack_size: 24, price: 350000 }])).rows[0].id);
    ok(riel.up === 350000 && riel.lt === 700000, "on a riel order she types riel");
    ok(!!(await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: P1L, qty: 1, pack_size: 24, price: 0 }])])), "a price of 0 is refused (that is a free sample)");
    ok(/sold in boxes only/.test((await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: P1L, qty: 1, price: 5 }])])) || ""), "her price doesn't open single bottles of a product sold in boxes only");
    draft = (await db.query(`select public.create_order($1, $2, 'USD', $3::jsonb) as id`, [p7.cust, ppRef, JSON.stringify([{ product_id: P1L, qty: 10, pack_size: 6, price: 19 }])])).rows[0].id;
  });
  await as(users.manager, async () => {
    const msg = await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: P1L, qty: 1, pack_size: 24, price: 88 }])]);
    ok(/Only the owner can set her own price/.test(msg || ""), "a manager can't", msg);
    ok(/Only the owner/.test((await fails(`update public.order_items set price_override = 1 where order_id = $1`, [draft])) || ""), "... nor change hers on a draft");
  });
  await as(users.sales, async () => {
    const msg = await fails(`select public.create_order($1, null, 'USD', $2::jsonb)`, [p7.cust, JSON.stringify([{ product_id: P1L, qty: 1, pack_size: 24, price: 88 }])]);
    ok(/Only an owner or manager can set the price/.test(msg || ""), "sales can't", msg);
    await db.query(`update public.order_items set qty = 12 where order_id = $1`, [draft]);
    let l = await first(draft);
    ok(l.up === 19 && l.lt === 228, "a colleague changes the quantity of her draft: her price stays", JSON.stringify(l));
    await db.query(`update public.order_items set pack_size = 24 where order_id = $1`, [draft]);
    l = await first(draft);
    ok(l.pack === 24 && l.own === null && l.up === 100, "... but her $19 for a box of 6 is not kept for a box of 24: that goes back to the list price", JSON.stringify(l));
  });
}

// ---------------------------------------------------------------- sales pay (Phase 8c, in two steps since 8d)
console.log("\nSALES PAY");
{
  // Made-up rates. The sales are put in months of their own (2027 and later), away from everything above.
  const [A, B] = [users.sales, users.sales2]; // Sreymom and Bopha
  const id = async (name) => (await db.query(`select id from public.customers where name = $1`, [name])).rows[0].id;
  const [angkor, lucky, walkIn] = [await id("Angkor Petro Station"), await id("Lucky Auto Parts"), (await db.query(`select id from public.customers where for_everyone order by created_at limit 1`)).rows[0].id];
  const box = (qty, product = p7.oil) => ({ product_id: product, qty, pack_size: 24 });
  /** Someone sells to a customer; the order is then dated `at` (Cambodia time), as if it was confirmed then. */
  const sell = async (who, customer, at, items, { currency = "USD", discount = 0 } = {}) => {
    const order = await as(who, async () => (await db.query(`select public.create_order($1, null, $2, $3::jsonb, $4, null, true) as id`, [customer, currency, JSON.stringify(items), discount])).rows[0].id);
    await db.query(`update public.orders set confirmed_at = $2 where id = $1`, [order, `${at}+07`]);
    return order;
  };
  /** The pay page's numbers for a month, by name ("Chantha Meas*" = a part that earns nothing). */
  const pay = (month) =>
    as(users.owner, async () =>
      Object.fromEntries(
        (await db.query(
          `select full_name || case when earns then '' else '*' end as who, active, orders, own_boxes::float as own, shared_boxes::float as shared, counted_boxes::float as boxes,
                  own_usd::float, shared_usd::float, own_khr::float, shared_khr::float, usd_per_box::float as rate, first_boxes as first, usd_after::float as after, own_percent::float as op, shared_percent::float as sp,
                  pay_usd::float as usd, pay_khr::float as khr
             from public.sales_pay($1)`, [`${month}-01`])).rows.map(({ who, ...r }) => [who, r]),
      ));
  /** `step`: [for the first ... boxes, then for each box]. */
  const rate = (person, month, usd, own, shared, [first, after] = [null, null]) =>
    as(users.owner, () => db.query(`insert into public.pay_rates (salesperson_id, from_month, usd_per_box, own_percent, shared_percent, first_boxes, usd_after) values ($1, $2, $3, $4, $5, $6, $7)`, [person, `${month}-01`, usd, own, shared, first, after]));
  const show = (r, ...keys) => JSON.stringify(keys.map((k) => r?.[k]));
  await as(users.owner, () => db.query(`select public.save_customer_shares($1, array[$2]::uuid[])`, [lucky, B]));

  // ---- the example from the plan: 240 bottles of her own + half of a shared 120
  await sell(A, angkor, "2027-03-05 10:00", [box(5), { product_id: p7.oil, qty: 10, pack_size: 6 }, { product_id: p7.oil, qty: 60 }]);
  await sell(B, lucky, "2027-03-06 10:00", [box(5)]);
  let m = await pay("2027-03");
  ok(m["Sreymom Kim"].own === 10 && m["Sreymom Kim"].shared === 2.5 && m["Bopha Lim"].own === 0 && m["Bopha Lim"].shared === 2.5, "240 bottles of her own (boxes of 24, of 6 and single ones) + half of a shared 120 = 12.5 boxes; Bopha gets the other 2.5", JSON.stringify(m));
  ok(m["Sreymom Kim"].own_usd === 5 * 160 + 10 * 40 + 60 * 7.5 && m["Sreymom Kim"].shared_usd === 400 && m["Bopha Lim"].shared_usd === 400, "... and the sales: $1,650 of her own, $400 of the shared $800 each");
  ok(Object.values(m).every((r) => r.usd === 0 && r.khr === 0 && r.rate === 0), "before the owner sets a rate, nobody is owed anything");
  await rate(null, "2027-03", 3, 0, 0);
  m = await pay("2027-03");
  ok(m["Sreymom Kim"].boxes === 12.5 && m["Sreymom Kim"].usd === 37.5 && m["Bopha Lim"].boxes === 2.5 && m["Bopha Lim"].usd === 7.5, "at a usual rate of $3 a box half a box pays half of it: 12.5 boxes $37.50, 2.5 boxes $7.50", JSON.stringify(m));

  // ---- rates: from a month on, per person, with "the usual one" for what is left empty
  await sell(A, angkor, "2027-04-02 09:00", [box(4)]);
  await rate(null, "2027-04", 4, 0, 0);
  ok((await pay("2027-03"))["Sreymom Kim"].usd === 37.5 && (await pay("2027-04"))["Sreymom Kim"].usd === 16 && (await pay("2027-02"))["Sreymom Kim"].rate === 0, "a new usual rate from April leaves March alone, and February has none");
  await rate(B, "2027-03", null, 1, 2);
  m = await pay("2027-03");
  ok(m["Bopha Lim"].rate === 3 && m["Bopha Lim"].usd === 7.5 + 8 && m["Sreymom Kim"].usd === 37.5, "Bopha gets 2% of shared sales on top (2.5 x $3 + 2% of $400 = $15.50); an empty number is the usual one", JSON.stringify(m["Bopha Lim"]));
  await rate(null, "2027-03", 3.5, 0, 0);
  m = await pay("2027-03");
  ok(m["Sreymom Kim"].usd === 43.75 && m["Bopha Lim"].usd === 8.75 + 8, "a corrected usual rate for the same month replaces the first one, for her too", JSON.stringify(m));
  await rate(B, "2027-04", null, null, null);
  ok(show((await pay("2027-04"))["Bopha Lim"], "rate", "op", "sp") === "[4,0,0]", "back to the usual rate from April: all three left empty");
  await as(users.owner, async () => {
    const bad = {
      "half a month": [`insert into public.pay_rates (salesperson_id, from_month, usd_per_box) values ($1, '2027-03-15', 1)`, [A]],
      "over 100 percent": [`insert into public.pay_rates (salesperson_id, from_month, own_percent) values ($1, '2027-03-01', 101)`, [A]],
      "below 0": [`insert into public.pay_rates (salesperson_id, from_month, usd_per_box) values ($1, '2027-03-01', -1)`, [A]],
      "a limit without what comes after it": [`insert into public.pay_rates (salesperson_id, from_month, first_boxes) values ($1, '2027-03-01', 10)`, [A]],
      "a limit of no boxes": [`insert into public.pay_rates (salesperson_id, from_month, first_boxes, usd_after) values ($1, '2027-03-01', 0, 1)`, [A]],
      "a usual rate with a gap": [`insert into public.pay_rates (from_month, usd_per_box) values ('2027-03-01', 1)`, []],
      "someone else's name on it": [`insert into public.pay_rates (salesperson_id, from_month, usd_per_box, created_by) values ($1, '2027-03-01', 1, $1)`, [A]],
      "a changed rate": [`update public.pay_rates set usd_per_box = 9`, []],
      "a deleted rate": [`delete from public.pay_rates`, []],
    };
    const accepted = [];
    for (const [what, [sql, params]] of Object.entries(bad)) if (!(await fails(sql, params))) accepted.push(what);
    ok(!accepted.length, `refused for the owner too: ${Object.keys(bad).join(", ")}`, accepted.join(", "));
  });

  // ---- what counts
  await rate(null, "2027-05", 3, 1, 0.5);
  await sell(users.manager, angkor, "2027-05-03 09:00", [box(2)], { discount: 20 });
  await sell(A, angkor, "2027-05-04 09:00", [box(1), { ...box(10), is_sample: true }]);
  const cancelled = await sell(A, angkor, "2027-05-05 09:00", [box(7)]);
  await as(users.manager, () => db.query(`select public.cancel_order($1, 'never collected')`, [cancelled]));
  await as(A, () => db.query(`select public.create_order($1, null, 'USD', $2::jsonb)`, [angkor, JSON.stringify([box(9)])]));
  m = await pay("2027-05");
  ok(m["Sreymom Kim"].own === 3 && m["Sreymom Kim"].own_usd === 460 && m["Sreymom Kim"].usd === 9 + 4.6 && m["Sreymom Kim"].orders === 2, "a discount lowers the sales ($300 + $160); free samples, cancelled orders and drafts don't count: 3 x $3 + 1% of $460 = $13.60", JSON.stringify(m["Sreymom Kim"]));
  ok(!m["Vannak Sok"] && !m["Vannak Sok*"], "the manager who typed the order in gets no part: it counts for whose customer it is");

  await sell(A, angkor, "2027-06-01 09:00", [{ product_id: p7.oil, qty: 7 }], { currency: "KHR" }); // 7 x 30,000 = 210,000 riel
  await sell(B, lucky, "2027-06-01 10:00", [{ product_id: p7.oil, qty: 1 }], { currency: "KHR" }); // 30,000 riel, shared
  await sell(A, angkor, "2027-06-02 09:00", [{ product_id: p7.oil, qty: 24 }]); // $180
  await rate(null, "2027-06", 3, 1.01, 0.55);
  m = await pay("2027-06");
  ok(show(m["Sreymom Kim"], "own_khr", "shared_khr", "own_usd", "shared_usd") === "[210000,15000,180,0]", "riel and dollar sales are kept apart", JSON.stringify(m["Sreymom Kim"]));
  ok(m["Sreymom Kim"].khr === Math.round(2121 + 82.5) && m["Sreymom Kim"].usd === 5.76, "boxes are paid in dollars, the percentage in the currency of the sale, rounded once: 31.5 bottles = 1.3125 boxes x $3 + 1.01% of $180 = $5.76, and 2,204 riel", JSON.stringify(m["Sreymom Kim"]));

  // ---- split between three; the owner's part is paid to nobody
  const kosal = await mkUser("kosal@amo.test", "Kosal Touch");
  await mkProfile(kosal, "Kosal Touch", "staff_sales", "PP-REF");
  await as(users.owner, () => db.query(`select public.save_customer_shares($1, array[$2, $3]::uuid[])`, [lucky, B, kosal]));
  await sell(A, lucky, "2027-07-01 09:00", [box(1)]);
  m = await pay("2027-07");
  ok(["Sreymom Kim", "Bopha Lim", "Kosal Touch"].every((n) => m[n].shared === 0.333333 && m[n].boxes === 0.333333 && m[n].usd === 1.29), "one box for three people: each is paid a third of it ($1 + 0.55% of a third of $160 = $1.29)", JSON.stringify(m));
  await sell(B, lucky, "2027-07-02 09:00", [box(1)]);
  await sell(kosal, lucky, "2027-07-03 09:00", [box(1)]);
  m = await pay("2027-07");
  ok(m["Kosal Touch"].shared === 1 && m["Kosal Touch"].boxes === 1 && m["Kosal Touch"].shared_usd === 160 && m["Kosal Touch"].usd === 3.88, "... and three such orders make exactly one box each: three thirds are not lost to rounding ($3 + 0.55% of $160)", JSON.stringify(m["Kosal Touch"]));
  await as(users.owner, () => db.query(`select public.save_customer_shares($1, array[$2]::uuid[])`, [lucky, users.owner]));
  await sell(A, lucky, "2027-08-01 09:00", [box(4)]);
  const own = (await db.query(`insert into public.customers (name, type, salesperson_id) values ('QA Owner Shop', 'retail', $1) returning id`, [users.owner])).rows[0].id;
  await sell(users.owner, own, "2027-08-02 09:00", [box(3)]);
  m = await pay("2027-08");
  ok(m["Sreymom Kim"].shared === 2 && m["Sreymom Kim"].usd === 6 + round2(0.0055 * 320) && show(m["Chantha Meas*"], "own", "shared", "rate", "usd", "khr") === "[3,2,0,0,0]", "shared with the owner: Sreymom gets her half, the owner's half and own customer are paid to nobody", JSON.stringify(m));

  // ---- the walk-in customer, and a customer that moves later
  await sell(B, walkIn, "2027-09-01 09:00", [box(1)]);
  await sell(A, angkor, "2027-09-02 09:00", [box(2)]);
  await as(users.owner, () => db.query(`update public.customers set salesperson_id = $2 where id = $1`, [angkor, B]));
  await sell(B, angkor, "2027-09-03 09:00", [box(5)]);
  m = await pay("2027-09");
  ok(m["Bopha Lim"].own === 1 + 5 && m["Sreymom Kim"].own === 2, "a walk-in sale counts for whoever made it; a customer that moves takes only its new sales along", JSON.stringify(m));
  await as(users.owner, () => db.query(`update public.customers set salesperson_id = $2 where id = $1`, [angkor, A]));

  // ---- midnight in Cambodia is the border (still the day before in London and New York)
  await sell(A, angkor, "2027-10-31 23:59:59", [box(1)]);
  await sell(A, angkor, "2027-11-01 00:00:00", [box(2)]);
  const months = [];
  for (const zone of ["UTC", "America/New_York", "Asia/Tokyo"]) {
    await db.exec(`set time zone '${zone}'`);
    months.push((await pay("2027-10"))["Sreymom Kim"].own, (await pay("2027-11"))["Sreymom Kim"].own);
  }
  await db.exec(`reset time zone`);
  ok(JSON.stringify(months) === "[1,2,1,2,1,2]", "one second before midnight in Cambodia is October, midnight is November, whatever the server's clock is set to", JSON.stringify(months));

  // ---- products that don't come in boxes of 24
  await sell(A, angkor, "2027-12-01 09:00", [{ product_id: x.brake, qty: 36 }, { product_id: x.brake, qty: 5, is_sample: true }, box(1, p4t["P4T-1L"]), { product_id: p4t["P4T-1L"], qty: 1, pack_size: 6 }]);
  const skipped = () => as(users.owner, async () => (await db.query(`select name_en, pieces::float as n from public.sales_pay_skipped('2027-12-01')`)).rows);
  const boxesInDec = async () => (await pay("2027-12"))["Sreymom Kim"].own;
  const setPieces = (who, n) => as(who, () => fails(`update public.products set pay_box_pieces = $2 where id = $1`, [x.brake, n]));
  ok((await boxesInDec()) === 1.25 && JSON.stringify(await skipped()) === '[{"name_en":"DOT4 Brake Fluid 500ml","n":36}]', "a product without a box of 24 doesn't count, and the page can say so (36 pieces, samples left out)", JSON.stringify([await boxesInDec(), await skipped()]));
  ok(/Only the owner/.test((await setPieces(users.manager, 12)) || "") && !!(await setPieces(users.sales, 12)) === false, "a manager can't say how it counts (sales can't change products at all)");
  ok((await boxesInDec()) === 1.25, "... and nothing changed");
  await setPieces(users.owner, 12);
  ok((await boxesInDec()) === 4.25 && (await skipped()).length === 0, "the owner says 12 pieces make one box: 36 pieces are 3 boxes more");
  await as(users.manager, () => db.query(`update public.products set name_en = name_en where id = $1`, [x.brake]));
  ok((await boxesInDec()) === 4.25, "a manager's save of the product keeps her number");
  await setPieces(users.owner, 0);
  ok((await boxesInDec()) === 1.25 && (await skipped()).length === 0, "0: it never counts, and the page stops mentioning it");
  await setPieces(users.owner, null);

  // ---- a promotion, and someone who leaves
  await rate(null, "2028-01", 3, 0, 0);
  const kosalShop = (await db.query(`insert into public.customers (name, type, salesperson_id) values ('QA Kosal Shop', 'retail', $1) returning id`, [kosal])).rows[0].id;
  await sell(kosal, kosalShop, "2028-01-10 09:00", [box(2)]);
  await db.query(`update public.profiles set role = 'manager' where id = $1`, [kosal]);
  await sell(kosal, kosalShop, "2028-01-20 09:00", [box(5)]);
  m = await pay("2028-01");
  ok(show(m["Kosal Touch"], "own", "usd") === "[2,6]" && show(m["Kosal Touch*"], "own", "usd") === "[5,0]", "promoted to manager: paid for the sales made before, not for the ones after", JSON.stringify(m));
  await db.query(`update public.profiles set role = 'staff_sales', active = false where id = $1`, [kosal]);
  ok((await pay("2028-01"))["Kosal Touch"]?.active === false && !(await pay("2028-02"))["Kosal Touch"] && !!(await pay("2028-02"))["Sreymom Kim"], "someone who left is still listed for the month they sold in, not after; active salespeople always are");

  // ---- the step: the first boxes of a month at one rate, every box after that at a lower one
  await as(users.owner, () => db.query(`select public.save_customer_shares($1, array[$2]::uuid[])`, [lucky, B]));
  await rate(null, "2028-03", 3, 0, 0, [10, 2]);
  const stepDay = (month, day) => `${month}-${String(day).padStart(2, "0")} 09:00`;
  await sell(A, angkor, stepDay("2028-03", 1), [box(9)]);
  const paidAt = {};
  for (const more of [1, 1, 1]) {
    await sell(A, angkor, stepDay("2028-03", 2), [box(more)]);
    const r = (await pay("2028-03"))["Sreymom Kim"];
    paidAt[r.boxes] = r.usd;
  }
  ok(JSON.stringify(paidAt) === '{"10":30,"11":32,"12":34}', "$3 for the first 10 boxes, then $2: 10 boxes $30, 11 boxes $32, 12 boxes $34 (only the boxes above 10 get the lower rate)", JSON.stringify(paidAt));
  ok(show((await pay("2028-03"))["Sreymom Kim"], "rate", "first", "after") === "[3,10,2]" && show((await pay("2028-01"))["Sreymom Kim"], "rate", "first", "after") === "[3,null,null]", "... from March on; January keeps one rate for every box");
  await sell(A, angkor, stepDay("2028-04", 1), [box(8)]);
  await sell(B, lucky, stepDay("2028-04", 2), [box(5)]); // shared: 2.5 boxes each
  m = await pay("2028-04");
  ok(m["Sreymom Kim"].boxes === 10.5 && m["Sreymom Kim"].usd === 31, "her own 8 and her half of a shared 5 count together: 10 boxes x $3, and the half box above the limit at the lower rate = $31", JSON.stringify(m["Sreymom Kim"]));
  await sell(A, angkor, stepDay("2028-04", 3), [{ product_id: p7.oil, qty: 2, pack_size: 6 }]);
  m = await pay("2028-04");
  ok(m["Sreymom Kim"].boxes === 11 && m["Sreymom Kim"].usd === 32, "two boxes of 6 make it 11 boxes: $32", JSON.stringify(m["Sreymom Kim"]));

  await rate(B, "2028-05", 2, null, null); // the lower rate from the first box on
  await sell(B, lucky, stepDay("2028-05", 1), [box(24)]);
  m = await pay("2028-05");
  ok(show(m["Bopha Lim"], "boxes", "rate", "first", "after", "usd") === "[12,2,10,2,24]" && m["Sreymom Kim"].usd === 34, "someone who only gets the lower rate: 12 x $2 = $24, while Sreymom gets 10 x $3 + 2 x $2 = $34 for the same boxes", JSON.stringify(m));
  await rate(B, "2028-05", null, null, null, [5, 1]);
  m = await pay("2028-05");
  ok(show(m["Bopha Lim"], "rate", "first", "after", "usd") === "[3,5,1,22]", "a step of her own on the usual rate: 5 x $3 + 7 x $1 = $22", JSON.stringify(m["Bopha Lim"]));
  await rate(B, "2028-05", null, null, null);

  await sell(A, angkor, stepDay("2028-06", 1), [{ product_id: p7.oil, qty: 1, pack_size: 6 }]);
  await sell(A, walkIn, stepDay("2028-06", 2), [{ product_id: p7.oil, qty: 1, pack_size: 6 }]);
  await sell(A, angkor, stepDay("2028-06", 3), [{ product_id: p7.oil, qty: 6 }]);
  m = await pay("2028-06");
  ok(m["Sreymom Kim"].own === 0.75 && m["Sreymom Kim"].boxes === 0.75 && m["Sreymom Kim"].usd === 2.25, "18 bottles in three small sales are three quarters of a box: $2.25", JSON.stringify(m["Sreymom Kim"]));
  await sell(A, walkIn, stepDay("2028-06", 4), [{ product_id: p7.oil, qty: 1, pack_size: 6 }]);
  ok((await pay("2028-06"))["Sreymom Kim"].usd === 3, "... 6 more make 24: one box, $3");
  await sell(A, angkor, stepDay("2028-07", 1), [{ product_id: p7.oil, qty: 23 }]);
  await sell(A, angkor, stepDay("2028-08", 1), [{ product_id: p7.oil, qty: 1 }]);
  const [july, august] = [(await pay("2028-07"))["Sreymom Kim"], (await pay("2028-08"))["Sreymom Kim"]];
  ok(july.boxes === 0.958333 && july.usd === 2.88 && august.usd === 0.13, "every bottle counts: 23 bottles in July pay 23/24 of $3 = $2.88, and a single one in August $0.13", JSON.stringify([july, august]));
  await as(users.owner, async () => {
    const usd = (await db.query(`select pay_usd::float as n from public.sales_pay('2028-03-01') where salesperson_id = $1`, [A])).rows[0].n;
    const id = (await db.query(`select public.mark_pay_paid($1, '2028-03-01', $2, 0) as id`, [A, usd])).rows[0].id;
    const [s] = (await db.query(`select counted_boxes::float as boxes, usd_per_box::float as rate, first_boxes as first, usd_after::float as after, pay_usd::float as usd from public.pay_statements where id = $1`, [id])).rows;
    ok(JSON.stringify(s) === '{"boxes":12,"rate":3,"first":10,"after":2,"usd":34}', "a paid month keeps the step it was paid by", JSON.stringify(s));
  });

  // ---- mark as paid
  const markPaid = (person, month, usd, khr = 0) => db.query(`select public.mark_pay_paid($1, $2, $3, $4) as id`, [person, `${month}-01`, usd, khr]).then((r) => r.rows[0].id);
  const refusal = (promise) => promise.then(() => "", (e) => e.message);
  const extra = await sell(A, angkor, "2027-03-20 09:00", [box(2)]);
  let paidId;
  await as(users.owner, async () => {
    ok(/numbers changed/.test(await refusal(markPaid(A, "2027-03", 43.75))), "an amount that is no longer right (an order came in since) is not saved");
    paidId = await markPaid(A, "2027-03", 50.75);
    const [s] = (await db.query(`select own_boxes::float as own, shared_boxes::float as shared, counted_boxes::float as boxes, usd_per_box::float as rate, first_boxes as first, pay_usd::float as usd, paid_by, month::text from public.pay_statements where id = $1`, [paidId])).rows;
    ok(JSON.stringify(s) === JSON.stringify({ own: 12, shared: 2.5, boxes: 14.5, rate: 3.5, first: null, usd: 50.75, paid_by: users.owner, month: "2027-03-01" }), "March is marked as paid and keeps its numbers, the half box too: 14.5 boxes x $3.50 = $50.75", JSON.stringify(s));
    ok(/already marked/.test(await refusal(markPaid(A, "2027-03", 50.75))), "... once");
    ok(/nothing to pay/.test(await refusal(markPaid(B, "2028-02", 0))), "a month with nothing to pay can't be marked");
    await db.query(`select public.cancel_order($1, 'brought back')`, [extra]);
    const [after] = (await db.query(`select pay_usd::float as usd from public.pay_statements where id = $1`, [paidId])).rows;
    ok(after.usd === 50.75 && (await db.query(`select pay_usd::float as usd from public.sales_pay('2027-03-01') where salesperson_id = $1`, [A])).rows[0].usd === 43.75, "an order cancelled later changes what the orders add up to, not what was paid");
    ok(!!(await fails(`update public.pay_statements set pay_usd = 1`)) && !!(await fails(`delete from public.pay_statements`)) && !!(await fails(`insert into public.pay_statements select * from public.pay_statements`)), "nobody writes a paid month directly, the owner neither");
    ok(/reason is required/.test((await fails(`select public.void_pay_statement($1, ' ')`, [paidId])) || ""), "voiding needs a reason");
    await db.query(`select public.void_pay_statement($1, 'an order came back')`, [paidId]);
    ok(/already voided/.test((await fails(`select public.void_pay_statement($1, 'again')`, [paidId])) || ""), "... and works once");
    await markPaid(A, "2027-03", 43.75);
    ok(await count(`select count(*) n from public.pay_statements where salesperson_id = $1 and month = '2027-03-01'`, [A]) === 2, "after that the month can be marked again; the voided one stays in the history");
  });
  ok(/cannot be changed/.test((await fails(`update public.pay_statements set pay_usd = 1 where voided_at is null`)) || "") && /cannot be changed/.test((await fails(`update public.pay_statements set void_reason = 'x' where voided_at is not null`)) || "") && !!(await fails(`delete from public.pay_statements`)), "not even over the database owner's connection");

  // ---- the orders behind a row
  await as(users.owner, async () => {
    const rows = (await db.query(`select code, customer_name, shared, people, boxes::float, sales::float from public.sales_pay_orders('2027-03-01', $1)`, [A])).rows;
    ok(rows.length === 2 && rows[0].customer_name === "Angkor Petro Station" && rows[0].boxes === 10 && rows[1].shared && rows[1].people === 2 && rows[1].boxes === 2.5 && rows[1].sales === 400, "the orders behind Sreymom's March: her own, and her half of the shared one", JSON.stringify(rows));
  });

  // ---- the owner only
  const secrets = [`select * from public.sales_pay('2027-03-01')`, `select * from public.sales_pay_orders('2027-03-01', '${A}')`, `select * from public.sales_pay_skipped('2027-03-01')`, `select public.mark_pay_paid('${B}', '2027-03-01', 16.75, 0)`, `select public.void_pay_statement('${paidId}', 'not mine')`, `insert into public.pay_rates (salesperson_id, from_month, usd_per_box) values ('${A}', '2027-03-01', 99)`];
  const PAY_TABLES = ["pay_rates", "pay_statements"];
  for (const [name, who] of [["manager", users.manager], ["sales", A], ["ops", users.ops], ["self sign-up", intruder]]) {
    await as(who, async () => {
      const seen = [];
      for (const t of PAY_TABLES) if (await count(`select count(*) n from public.${t}`)) seen.push(t);
      if (await count(`select count(*) n from public.audit_log where table_name = any($1)`, [PAY_TABLES])) seen.push("audit_log");
      for (const sql of secrets) if (!(await fails(sql))) seen.push(sql);
      ok(!seen.length, `${name}: reads no pay, no rates and no paid months, also not in the history, and sets no rate`, seen.join(" | "));
    });
  }
  await asAnon(async () => {
    const seen = [];
    for (const sql of [...secrets, ...PAY_TABLES.map((t) => `select * from public.${t}`)]) if (!(await fails(sql))) seen.push(sql);
    ok(!seen.length, "anonymous: nothing at all", seen.join(" | "));
  });
  await as(users.owner, async () => {
    ok(await count(`select count(*) n from public.audit_log where table_name = 'pay_rates'`) > 0 && await count(`select count(*) n from public.audit_log where table_name = 'pay_statements'`) === 4, "the owner reads the history of rates and paid months");
    for (const fn of ["public.sales_pay_parts('2027-03-01')", "public.pay_box_sizes()"]) ok(!!(await fails(`select * from ${fn}`)), `internal ${fn.split("(")[0].slice(7)}() not callable`);
  });
  await as(users.manager, async () => {
    ok(await count(`select count(*) n from public.audit_log where table_name = 'products'`) > 0, "a manager still reads the rest of the history");
  });

  // put the demo people and customers back for the checks below
  await as(users.owner, () => db.query(`select public.save_customer_shares($1, array[$2]::uuid[])`, [lucky, B]));
}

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
