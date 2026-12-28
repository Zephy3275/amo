// npm run test:rls   (development branch, after npm run seed)
//
// Signs in as each test user through Neon Auth and queries the Neon Data API
// with that user's own JWT, exactly like the app, trying reads and writes
// that must be refused. Nothing changes when the policies are right: every
// write here is expected to fail.
import { dataApi, signInToDataApi } from "./lib/neon-session.mjs";

const PASSWORD = process.env.SEED_PASSWORD ?? "Amo-demo-2026";
const DATA_API_URL = process.env.NEON_DATA_API_URL;
if (!DATA_API_URL || !process.env.NEON_AUTH_BASE_URL) {
  console.error("Set NEON_AUTH_BASE_URL and NEON_DATA_API_URL in .env.local");
  process.exit(1);
}

async function signedIn(email) {
  try {
    return await signInToDataApi(email, PASSWORD);
  } catch (error) {
    console.error(`${error.message}\n(did you run npm run seed?)`);
    process.exit(1);
  }
}

const results = [];
async function check(role, name, fn) {
  try {
    results.push({ role, check: name, result: (await fn()) ? "PASS" : "FAIL" });
  } catch (e) {
    results.push({ role, check: name, result: `FAIL (${e.message})` });
  }
}
const rows = async (q) => {
  const { data, error } = await q;
  return error ? [] : (data ?? []);
};
const refused = async (q) => {
  const { data, error } = await q;
  return Boolean(error) || (Array.isArray(data) && data.length === 0);
};
/** A raw Data API request with the given Authorization header. */
const rawStatus = async (path, authorization) =>
  (await fetch(`${DATA_API_URL}/${path}`, { headers: authorization ? { authorization } : {} })).status;

const anon = dataApi();
const sales = await signedIn("sales@amo.test");
const ops = await signedIn("ops@amo.test");
const manager = await signedIn("manager@amo.test");
const owner = await signedIn("owner@amo.test");

await check("anon", "cannot read products", async () => refused(anon.from("products").select("id")));
await check("anon", "cannot read orders", async () => refused(anon.from("orders").select("id")));
await check("anon", "cannot read the exchange rate", async () => refused(anon.from("exchange_rates").select("khr_per_usd")));
await check("anon", "cannot call RPCs", async () => Boolean((await anon.rpc("current_user_role")).error));
await check("anon", "a junk token is refused", async () => (await rawStatus("products?select=id", "Bearer not-a-jwt")) >= 400);
await check("anon", "a forged token (sales JWT with the owner's id) is refused", async () => {
  const [header, payload, signature] = sales.jwt.split(".");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  claims.sub = owner.user.id;
  const forged = [header, Buffer.from(JSON.stringify(claims)).toString("base64url"), signature].join(".");
  return (await rawStatus("product_costs?select=id", `Bearer ${forged}`)) >= 400;
});

await check("sales", "cannot read product_costs", async () => (await rows(sales.db.from("product_costs").select("id"))).length === 0);
await check("sales", "cannot insert product_costs", async () => {
  const [p] = await rows(sales.db.from("products").select("id").limit(1));
  const { error } = await sales.db.from("product_costs").insert({ product_id: p.id, cost_price: 1, currency: "USD" });
  return Boolean(error);
});
await check("sales", "cannot read audit_log", async () => (await rows(sales.db.from("audit_log").select("id"))).length === 0);
await check("sales", "only sees own facility orders", async () => {
  const data = await rows(sales.db.from("order_balances").select("facility_code"));
  return data.length > 0 && data.every((o) => o.facility_code === "PP-REF");
});
await check("sales", "cannot record stock movements", async () => {
  const [t] = await rows(sales.db.from("tanks").select("id, product_id").eq("code", "PP-D01"));
  const { error } = await sales.db.rpc("record_movement", { p_type: "IN", p_product_id: t.product_id, p_qty: 1, p_to_tank_id: t.id });
  return Boolean(error);
});
await check("sales", "cannot change payments", async () => Boolean((await sales.db.from("payments").update({ amount: 1 }).neq("amount", 0)).error));
await check("sales", "cannot delete orders", async () => Boolean((await sales.db.from("orders").delete().neq("code", "")).error));
await check("sales", "cannot set order status directly", async () =>
  Boolean((await sales.db.from("orders").update({ status: "cancelled" }).neq("code", "")).error),
);
await check("sales", "cannot void payments", async () => {
  const [p] = await rows(sales.db.from("payments").select("id").limit(1));
  return !p || Boolean((await sales.db.rpc("void_payment", { p_payment_id: p.id, p_reason: "test" })).error);
});
await check("sales", "cannot promote self to owner", async () => {
  await sales.db.from("profiles").update({ role: "owner" }).eq("id", sales.user.id);
  const [me] = await rows(sales.db.from("profiles").select("role").eq("id", sales.user.id));
  return me?.role === "staff_sales";
});
await check("sales", "reads the exchange rate", async () => (await sales.db.from("exchange_rates").select("khr_per_usd")).error === null);
await check("sales", "cannot set the exchange rate", async () =>
  Boolean((await sales.db.from("exchange_rates").insert({ khr_per_usd: 4100 })).error),
);
await check("sales", "cannot call admin_upsert_profile", async () =>
  Boolean((await sales.db.rpc("admin_upsert_profile", { p_user_id: sales.user.id, p_full_name: "x", p_role: "owner" })).error),
);
await check("sales", "cannot give a discount (owner and manager only)", async () => {
  // A valid order for the sales user's own facility, refused only for its discount (nothing is created).
  const [c] = await rows(sales.db.from("customers").select("id").eq("active", true).limit(1));
  const [f] = await rows(sales.db.from("facilities").select("id").eq("code", "PP-REF"));
  const [p] = await rows(sales.db.from("products").select("id, currency").eq("unit", "unit").eq("active", true).limit(1));
  const { error } = await sales.db.rpc("create_order", {
    p_customer_id: c.id,
    p_facility_id: f.id,
    p_currency: p.currency,
    p_items: [{ product_id: p.id, qty: 1 }],
    p_discount: 1,
  });
  return /Only an owner or manager can give a discount/.test(error?.message ?? "");
});

await check("ops", "cannot read customers", async () => (await rows(ops.db.from("customers").select("id"))).length === 0);
await check("ops", "cannot read payments", async () => (await rows(ops.db.from("payments").select("id"))).length === 0);
await check("ops", "cannot read product_costs", async () => (await rows(ops.db.from("product_costs").select("id"))).length === 0);
await check("ops", "cannot move stock at another facility", async () => {
  const [t] = await rows(ops.db.from("tanks").select("id, product_id").eq("code", "KD-D01"));
  const { error } = await ops.db.rpc("record_movement", { p_type: "IN", p_product_id: t.product_id, p_qty: 1, p_to_tank_id: t.id, p_reason: "rls test" });
  return Boolean(error);
});
await check("ops", "cannot create orders", async () => {
  const [c] = await rows(sales.db.from("customers").select("id").limit(1));
  const [t] = await rows(ops.db.from("tanks").select("id, product_id, facility_id").eq("code", "PP-D01"));
  const { error } = await ops.db.rpc("create_order", {
    p_customer_id: c.id,
    p_facility_id: t.facility_id,
    p_currency: "KHR",
    p_items: [{ product_id: t.product_id, tank_id: t.id, qty: 1 }],
  });
  return Boolean(error);
});

await check("manager", "cannot read product_costs", async () => (await rows(manager.db.from("product_costs").select("id"))).length === 0);
await check("manager", "cannot read cost changes in audit_log", async () =>
  (await rows(manager.db.from("audit_log").select("id").eq("table_name", "product_costs"))).length === 0,
);
await check("manager", "reads all orders", async () => (await rows(manager.db.from("orders").select("facility_id"))).length > 0);
await check("manager", "cannot call admin_upsert_profile", async () =>
  Boolean((await manager.db.rpc("admin_upsert_profile", { p_user_id: manager.user.id, p_full_name: "x", p_role: "owner" })).error),
);

// Settings (Phase 7b). Writes re-send the current values, so even a broken
// policy could not flip the stock switch the test site runs on: the update
// must come back with no rows for everyone but the owner.
const [settings] = await rows(owner.db.from("app_settings").select("track_stock, default_facility_id"));
const resend = (who) =>
  who.db
    .from("app_settings")
    .update({ track_stock: settings?.track_stock, default_facility_id: settings?.default_facility_id ?? null })
    .eq("singleton", true)
    .select("id");
await check("anon", "cannot read the settings", async () => refused(anon.from("app_settings").select("track_stock")));
for (const [name, who] of [["sales", sales], ["ops", ops], ["manager", manager]]) {
  await check(name, "reads the settings", async () => (await rows(who.db.from("app_settings").select("track_stock"))).length === 1);
  await check(name, "cannot change the settings", async () => refused(resend(who)));
}
await check("sales", "cannot call the internal stock_tracked()", async () => Boolean((await sales.db.rpc("stock_tracked")).error));
await check("sales", "order_facility_id() is the sales person's facility", async () => {
  const [f] = await rows(sales.db.from("facilities").select("id").eq("code", "PP-REF"));
  return (await sales.db.rpc("order_facility_id")).data === f?.id;
});
await check("owner", "can change the settings (same values re-sent)", async () => (await rows(resend(owner))).length === 1);

// Boxes and typed prices (Phase 7c). Nothing here can succeed: each write is refused.
await check("anon", "cannot read box sizes", async () => refused(anon.from("product_boxes").select("id")));
await check("sales", "reads box sizes", async () => (await sales.db.from("product_boxes").select("id")).error === null);
await check("sales", "cannot add box sizes", async () => {
  const [p] = await rows(sales.db.from("products").select("id").eq("unit", "unit").limit(1));
  return Boolean((await sales.db.from("product_boxes").insert({ product_id: p.id, bottles: 999 })).error);
});
await check("sales", "cannot type a price on an order line", async () => {
  const [c] = await rows(sales.db.from("customers").select("id").eq("active", true).limit(1));
  const [p] = await rows(sales.db.from("products").select("id, currency").eq("unit", "unit").eq("active", true).limit(1));
  const { error } = await sales.db.rpc("create_order", {
    p_customer_id: c.id,
    p_facility_id: null,
    p_currency: p.currency,
    p_items: [{ product_id: p.id, qty: 1, price: 0.01 }],
  });
  return Boolean(error);
});

// Prices by quantity (Phase 8b). The price change re-sends each step's own
// price, so even a broken rule could not alter the owner's list.
await check("anon", "cannot read price steps", async () => refused(anon.from("product_box_tiers").select("id")));
await check("sales", "reads price steps", async () => (await sales.db.from("product_box_tiers").select("id")).error === null);
await check("sales", "cannot add or change a price step", async () => {
  const [step] = await rows(owner.db.from("product_box_tiers").select("id, box_id, box_price").limit(1));
  if (!step) throw new Error("no price steps here: npm run seed:amo-demo");
  const added = await sales.db.from("product_box_tiers").insert({ box_id: step.box_id, min_boxes: 99999, box_price: 1 });
  return Boolean(added.error) && (await refused(sales.db.from("product_box_tiers").update({ box_price: step.box_price }).eq("id", step.id).select("id")));
});
await check("sales", "cannot sell a single bottle of a product sold in boxes only", async () => {
  const [c] = await rows(sales.db.from("customers").select("id").eq("active", true).limit(1));
  const [p] = await rows(sales.db.from("products").select("id").eq("boxes_only", true).eq("active", true).limit(1));
  if (!p) throw new Error("no boxes-only product here: npm run seed:amo-demo");
  const { error } = await sales.db.rpc("create_order", { p_customer_id: c.id, p_facility_id: null, p_currency: "USD", p_items: [{ product_id: p.id, qty: 1 }] });
  return /sold in boxes only/.test(error?.message ?? "");
});

// The order counter (Phase 8, no gaps) is for the database only. The write
// sends just a timestamp, so even a broken rule could not reset the numbers.
await check("anon", "cannot read the order counter", async () => refused(anon.from("doc_counters").select("name")));
await check("sales", "cannot read the order counter", async () => refused(sales.db.from("doc_counters").select("name")));
await check("owner", "cannot read or change the order counter", async () =>
  (await refused(owner.db.from("doc_counters").select("name"))) &&
  (await refused(owner.db.from("doc_counters").update({ updated_at: new Date().toISOString() }).eq("name", "order").select("name"))),
);

await check("owner", "reads product_costs", async () => (await rows(owner.db.from("product_costs").select("id"))).length > 0);
await check("owner", "tank levels add up to the ledger", async () => {
  const levels = await rows(owner.db.from("tank_levels").select("tank_id, volume_l"));
  const moves = await rows(owner.db.from("stock_movements").select("from_tank_id, to_tank_id, qty").limit(10000));
  return (
    levels.length > 0 &&
    levels.every((l) => {
      const sum = moves.reduce((s, m) => s + (m.to_tank_id === l.tank_id ? Number(m.qty) : m.from_tank_id === l.tank_id ? -Number(m.qty) : 0), 0);
      return Math.abs(sum - Number(l.volume_l)) < 0.05;
    })
  );
});

console.table(results);
const failed = results.filter((r) => r.result !== "PASS").length;
console.log(failed ? `\n${failed} check(s) FAILED` : `\nAll ${results.length} RLS checks passed`);
process.exit(failed ? 1 : 0);
