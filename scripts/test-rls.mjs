// npm run test:rls
// Signs in as each test user through the public API (publishable key, just
// like the browser) and tries reads/writes that must be refused. Nothing is
// changed when the policies are right: every write here is expected to fail.
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const PASSWORD = process.env.SEED_PASSWORD ?? "Oily-demo-2026";
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local");
  process.exit(1);
}

const client = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
async function signedIn(email) {
  const c = client();
  const { error } = await c.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign in ${email}: ${error.message} (did you run npm run seed?)`);
  return c;
}

const results = [];
async function check(role, name, fn) {
  try {
    const ok = await fn();
    results.push({ role, check: name, result: ok ? "PASS" : "FAIL" });
  } catch (e) {
    results.push({ role, check: name, result: `FAIL (${e.message})` });
  }
}
const rows = async (q) => {
  const { data, error } = await q;
  return error ? [] : data ?? [];
};
const refused = async (q) => {
  const { data, error } = await q;
  return Boolean(error) || (Array.isArray(data) && data.length === 0);
};

const anon = client();
const sales = await signedIn("sales@oily.test");
const ops = await signedIn("ops@oily.test");
const manager = await signedIn("manager@oily.test");
const owner = await signedIn("owner@oily.test");

await check("anon", "cannot read products", async () => refused(anon.from("products").select("id")));
await check("anon", "cannot read orders", async () => refused(anon.from("orders").select("id")));

await check("sales", "cannot read product_costs", async () => (await rows(sales.from("product_costs").select("id"))).length === 0);
await check("sales", "cannot insert product_costs", async () => {
  const [p] = await rows(sales.from("products").select("id").limit(1));
  const { error } = await sales.from("product_costs").insert({ product_id: p.id, cost_price: 1, currency: "USD" });
  return Boolean(error);
});
await check("sales", "cannot read audit_log", async () => (await rows(sales.from("audit_log").select("id"))).length === 0);
await check("sales", "only sees own facility orders", async () => {
  const data = await rows(sales.from("order_balances").select("facility_code"));
  return data.length > 0 && data.every((o) => o.facility_code === "PP-REF");
});
await check("sales", "cannot record stock movements", async () => {
  const [t] = await rows(sales.from("tanks").select("id, product_id").eq("code", "PP-D01"));
  const { error } = await sales.rpc("record_movement", { p_type: "IN", p_product_id: t.product_id, p_qty: 1, p_to_tank_id: t.id });
  return Boolean(error);
});
await check("sales", "cannot change payments", async () => Boolean((await sales.from("payments").update({ amount: 1 }).neq("amount", 0)).error));
await check("sales", "cannot delete orders", async () => Boolean((await sales.from("orders").delete().neq("code", "")).error));
await check("sales", "cannot set order status directly", async () => Boolean((await sales.from("orders").update({ status: "cancelled" }).neq("code", "")).error));
await check("sales", "cannot void payments", async () => {
  const [p] = await rows(sales.from("payments").select("id").limit(1));
  return !p || Boolean((await sales.rpc("void_payment", { p_payment_id: p.id, p_reason: "test" })).error);
});
await check("sales", "cannot promote self to owner", async () => {
  const { data: u } = await sales.auth.getUser();
  await sales.from("profiles").update({ role: "owner" }).eq("id", u.user.id);
  const [me] = await rows(sales.from("profiles").select("role").eq("id", u.user.id));
  return me?.role === "staff_sales";
});

await check("ops", "cannot read customers", async () => (await rows(ops.from("customers").select("id"))).length === 0);
await check("ops", "cannot read payments", async () => (await rows(ops.from("payments").select("id"))).length === 0);
await check("ops", "cannot read product_costs", async () => (await rows(ops.from("product_costs").select("id"))).length === 0);
await check("ops", "cannot move stock at another facility", async () => {
  const [t] = await rows(ops.from("tanks").select("id, product_id").eq("code", "KD-D01"));
  const { error } = await ops.rpc("record_movement", { p_type: "IN", p_product_id: t.product_id, p_qty: 1, p_to_tank_id: t.id, p_reason: "rls test" });
  return Boolean(error);
});
await check("ops", "cannot create orders", async () => {
  const [c] = await rows(sales.from("customers").select("id").limit(1));
  const [t] = await rows(ops.from("tanks").select("id, product_id, facility_id").eq("code", "PP-D01"));
  const { error } = await ops.rpc("create_order", {
    p_customer_id: c.id,
    p_facility_id: t.facility_id,
    p_currency: "KHR",
    p_items: [{ product_id: t.product_id, tank_id: t.id, qty: 1 }],
  });
  return Boolean(error);
});

await check("manager", "cannot read product_costs", async () => (await rows(manager.from("product_costs").select("id"))).length === 0);
await check("manager", "cannot read cost changes in audit_log", async () =>
  (await rows(manager.from("audit_log").select("id").eq("table_name", "product_costs"))).length === 0,
);
await check("manager", "reads all orders", async () => (await rows(manager.from("orders").select("facility_id"))).length > 0);

await check("owner", "reads product_costs", async () => (await rows(owner.from("product_costs").select("id"))).length > 0);
await check("owner", "tank levels add up to the ledger", async () => {
  const levels = await rows(owner.from("tank_levels").select("tank_id, volume_l"));
  const moves = await rows(owner.from("stock_movements").select("from_tank_id, to_tank_id, qty").limit(10000));
  return levels.every((l) => {
    const sum = moves.reduce((s, m) => s + (m.to_tank_id === l.tank_id ? Number(m.qty) : m.from_tank_id === l.tank_id ? -Number(m.qty) : 0), 0);
    return Math.abs(sum - Number(l.volume_l)) < 0.05;
  });
});

console.table(results);
const failed = results.filter((r) => r.result !== "PASS").length;
console.log(failed ? `\n${failed} check(s) FAILED` : `\nAll ${results.length} RLS checks passed`);
process.exit(failed ? 1 : 0);
