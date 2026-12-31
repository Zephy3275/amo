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

// Many requests at once make the Data API open new database connections. Until 20261228200000_signed_in_user.sql the
// first request on each of them was taken for nobody, and answered with empty lists instead of an error.
await check("owner", "is recognised on every one of 40 requests at once", async () => {
  const answers = await Promise.all(Array.from({ length: 40 }, () => owner.db.rpc("current_user_role")));
  const known = answers.filter((a) => a.data === "owner").length;
  if (known < 40) throw new Error(`only ${known} of 40`);
  return true;
});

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

// Whose customer is it (Phase 8b). npm run seed gives the demo customers their
// people: one is the owner's, one Sreymom shares with Bopha.
const sales2 = await signedIn("sales2@amo.test");
const customerId = async (name) => (await rows(owner.db.from("customers").select("id").eq("name", name)))[0]?.id;
const ownersCustomer = await customerId("Mekong Logistics Co., Ltd.");
const sharedCustomer = await customerId("Lucky Auto Parts");
const sreymoms = await customerId("Angkor Petro Station");
await check("anon", "cannot read who shares a customer, or whose sale an order was", async () =>
  (await refused(anon.from("customer_shares").select("id"))) && (await refused(anon.from("order_salespeople").select("id"))),
);
await check("sales", "cannot read the owner's customer or its orders", async () =>
  Boolean(ownersCustomer) &&
  (await rows(sales.db.from("customers").select("id").eq("id", ownersCustomer))).length === 0 &&
  (await rows(sales.db.from("order_balances").select("order_id").eq("customer_id", ownersCustomer))).length === 0,
);
await check("sales", "cannot sell to the owner's customer", async () => {
  const [p] = await rows(sales.db.from("products").select("id, currency").eq("unit", "unit").eq("active", true).eq("boxes_only", false).limit(1));
  const { error } = await sales.db.rpc("create_order", { p_customer_id: ownersCustomer, p_facility_id: null, p_currency: p.currency, p_items: [{ product_id: p.id, qty: 1 }] });
  return error?.code === "42501";
});
await check("sales", "sees only her own, shared and walk-in customers", async () => {
  const seen = await rows(sales.db.from("customers").select("salesperson_id, for_everyone, shares:customer_shares(salesperson_id, active)"));
  return seen.length > 0 && seen.every((c) => c.for_everyone || c.salesperson_id === sales.user.id || c.shares.some((s) => s.active && s.salesperson_id === sales.user.id));
});
await check("sales2", "sees the customer shared with her, not Sreymom's own", async () => {
  const seen = (await rows(sales2.db.from("customers").select("id"))).map((c) => c.id);
  return seen.includes(sharedCustomer) && !seen.includes(sreymoms);
});
await check("sales2", "cannot take over, un-share or hand on a shared customer", async () => {
  const take = await sales2.db.from("customers").update({ salesperson_id: sales2.user.id }).eq("id", sharedCustomer).select("id");
  const unshare = await sales2.db.rpc("save_customer_shares", { p_customer_id: sharedCustomer, p_salesperson_ids: [] });
  const direct = await sales2.db.from("customer_shares").insert({ customer_id: sharedCustomer, salesperson_id: owner.user.id });
  return Boolean(take.error) && Boolean(unshare.error) && Boolean(direct.error);
});
await check("sales", "a phone number tells whose customer it is, and nothing else", async () => {
  const [c] = await rows(owner.db.from("customers").select("phone").eq("id", ownersCustomer));
  const { data } = await sales.db.rpc("customer_phone_owner", { p_phone: c.phone });
  return data?.length === 1 && JSON.stringify(Object.keys(data[0])) === '["salesperson"]' && data[0].salesperson === "Chantha Meas";
});
await check("sales", "cannot save a link that isn't Google Maps", async () =>
  Boolean((await sales.db.from("customers").update({ map_url: "https://example.com/maps" }).eq("id", sreymoms)).error),
);
await check("sales", "cannot call the internal rules", async () =>
  Boolean((await sales.db.rpc("sale_belongs_to", { p_customer_id: sreymoms, p_created_by: sales.user.id })).error) &&
  Boolean((await sales.db.rpc("sales_may_use_order", { p_customer_id: sreymoms, p_created_by: sales.user.id, p_facility_id: sreymoms })).error),
);
await check("ops", "reads no shares, sales or salespeople", async () =>
  (await rows(ops.db.from("customer_shares").select("id"))).length === 0 &&
  (await rows(ops.db.from("order_salespeople").select("id"))).length === 0 &&
  (await rows(ops.db.rpc("salespeople_names"))).length === 0,
);

// Sales pay (Phase 8c) is the owner's alone. Nothing here can succeed: the amounts are impossible and the rate is 0.
const thisMonth = `${new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 7)}-01`;
/** Refused by a rule of ours. An answer about the schema cache is no refusal: it hides whether the rule works. */
const denied = ({ error }) => {
  if (/schema cache/.test(error?.message ?? "")) throw new Error("the Data API doesn't know sales pay yet: Refresh schema cache (README)");
  return Boolean(error);
};
await check("owner", "reads what is owed this month, for salespeople only", async () => {
  const pay = await owner.db.rpc("sales_pay", { p_month: thisMonth });
  if (pay.error) throw new Error(pay.error.message);
  const paid = pay.data.filter((p) => p.earns);
  return paid.some((p) => p.salesperson_id === sales.user.id) && pay.data.every((p) => p.earns || (Number(p.pay_usd) === 0 && Number(p.pay_khr) === 0));
});
for (const [name, who] of [["anon", { db: anon }], ["sales", sales], ["ops", ops], ["manager", manager]]) {
  await check(name, "reads no rates and no paid months", async () => {
    const res = await Promise.all(["pay_rates", "pay_statements"].map((t) => who.db.from(t).select("id")));
    return res.every((r) => denied(r) || r.data.length === 0);
  });
  await check(name, "cannot see sales pay, set a rate, mark a month as paid or void one", async () => {
    const res = await Promise.all([
      who.db.rpc("sales_pay", { p_month: thisMonth }),
      who.db.rpc("sales_pay_orders", { p_month: thisMonth, p_salesperson_id: sales.user.id }),
      who.db.rpc("sales_pay_skipped", { p_month: thisMonth }),
      who.db.rpc("mark_pay_paid", { p_salesperson_id: sales.user.id, p_month: thisMonth, p_pay_usd: -1, p_pay_khr: -1 }),
      who.db.rpc("void_pay_statement", { p_statement_id: sales.user.id, p_reason: "rls test" }),
      who.db.from("pay_rates").insert({ salesperson_id: sales.user.id, from_month: thisMonth, usd_per_box: 0 }),
    ]);
    return res.every(denied);
  });
}
await check("manager", "finds nothing about pay in audit_log", async () => {
  const { data, error } = await manager.db.from("audit_log").select("id").in("table_name", ["pay_rates", "pay_settings", "pay_statements"]);
  return error === null && data.length === 0;
});
await check("manager", "cannot say how a product counts for sales pay", async () => {
  // A product sold by the litre never counts, so even a broken rule could not change anyone's pay.
  const res = await manager.db.from("products").update({ pay_box_pieces: 7 }).eq("sku", "DSL").select("id");
  return denied(res) && /Only the owner/.test(res.error.message);
});

// The owner's own customers (Phase 8d): nobody else sees Mekong Logistics or its orders, managers neither. Writes re-send
// what is there already, name a person who can't have it, or are refused before anything changes.
const [apart] = await rows(owner.db.from("app_settings").select("managers_see_owner_customers"));
if (apart?.managers_see_owner_customers !== false) console.warn("NOTE: 'Managers can see my own customers' is on here: switch it off on the Customers page, or the checks below fail.");
const hers = await rows(owner.db.from("orders").select("id, status").eq("customer_id", ownersCustomer));
const herPayments = await rows(owner.db.from("payments").select("id").in("order_id", hers.map((o) => o.id)));
await check("owner", "sees her own customer, its orders and payments", async () => Boolean(ownersCustomer) && hers.length > 0 && herPayments.length > 0);
await check("manager", "cannot read the owner's customer, its orders, lines, payments or whose sale they were", async () => {
  const ids = hers.map((o) => o.id);
  const seen = await Promise.all([
    manager.db.from("customers").select("id").eq("id", ownersCustomer),
    manager.db.from("order_balances").select("order_id").eq("customer_id", ownersCustomer),
    manager.db.from("order_items").select("id").in("order_id", ids),
    manager.db.from("payments").select("id").in("id", herPayments.map((p) => p.id)),
    manager.db.from("order_salespeople").select("id").in("order_id", ids),
  ]);
  return seen.every((r) => r.error === null && r.data.length === 0);
});
await check("manager", "still reads the other customers and their orders", async () =>
  (await rows(manager.db.from("customers").select("id").eq("id", sreymoms))).length === 1 && (await rows(manager.db.from("orders").select("id").eq("customer_id", sreymoms).limit(1))).length === 1,
);
await check("manager", "cannot sell to it, change its orders or void its payments", async () => {
  const [p] = await rows(manager.db.from("products").select("id, currency").eq("unit", "unit").eq("active", true).eq("boxes_only", false).limit(1));
  const res = await Promise.all([
    manager.db.rpc("create_order", { p_customer_id: ownersCustomer, p_facility_id: null, p_currency: p.currency, p_items: [{ product_id: p.id, qty: 1 }] }),
    manager.db.rpc("void_payment", { p_payment_id: herPayments[0].id, p_reason: "rls test" }),
    ...hers.filter((o) => o.status === "confirmed").slice(0, 1).map((o) => manager.db.rpc("mark_order_delivered", { p_order_id: o.id })),
  ]);
  return res.every(denied);
});
await check("manager", "cannot edit, take, give or share the owner's customers", async () => {
  const edit = await manager.db.from("customers").update({ type: "company" }).eq("id", ownersCustomer).select("id");
  const give = await manager.db.from("customers").update({ salesperson_id: owner.user.id }).eq("id", sreymoms).select("id");
  const share = await manager.db.rpc("save_customer_shares", { p_customer_id: ownersCustomer, p_salesperson_ids: [manager.user.id] });
  return edit.error === null && edit.data.length === 0 && /Only the owner/.test(give.error?.message ?? "") && /Only the owner/.test(share.error?.message ?? "");
});
await check("manager", "learns from the phone number that it is hers, and nothing else", async () => {
  const [c] = await rows(owner.db.from("customers").select("phone").eq("id", ownersCustomer));
  const { data } = await manager.db.rpc("customer_phone_owner", { p_phone: c.phone });
  return JSON.stringify(data) === '[{"salesperson":"Chantha Meas"}]';
});
await check("manager", "cannot read the history of customers, orders and payments", async () => {
  const { data, error } = await manager.db.from("audit_log").select("id").in("table_name", ["customers", "customer_shares", "orders", "order_items", "order_salespeople", "payments"]).limit(1);
  return error === null && data.length === 0;
});
for (const [name, who] of [["manager", manager], ["sales", sales], ["ops", ops]]) {
  await check(name, "cannot switch 'Managers can see my own customers'", async () =>
    refused(who.db.from("app_settings").update({ managers_see_owner_customers: false }).eq("singleton", true).select("id")),
  );
}
await check("sales", "cannot change the photo of a customer she doesn't see, or point hers at another one's", async () => {
  const other = await sales.db.from("customers").update({ photo: null }).eq("id", ownersCustomer).select("id");
  const wrong = await sales.db.from("customers").update({ photo: `customers/${ownersCustomer}/0123456789abcdef0123456789abcdef.jpg` }).eq("id", sreymoms).select("id");
  return other.error === null && other.data.length === 0 && Boolean(wrong.error);
});
await check("sales", "cannot save a customer with neither a phone number nor a name", async () =>
  /phone number or a name/.test((await sales.db.from("customers").insert({ name: " ", phone: "", type: "retail" })).error?.message ?? ""),
);

// The owner's own price (Phase 8d). Each order is refused for its price alone, so nothing is created.
for (const [name, who, said] of [["manager", manager, /Only the owner can set her own price/], ["sales", sales, /Only an owner or manager can set the price/]]) {
  await check(name, "cannot type a price for a product with a list price", async () => {
    const [p] = await rows(owner.db.from("products").select("id").eq("sku", "AMO-P4T-1040-1L"));
    const { error } = await who.db.rpc("create_order", { p_customer_id: sreymoms, p_facility_id: null, p_currency: "USD", p_items: [{ product_id: p.id, qty: 1, pack_size: 24, price: 0.01 }] });
    return said.test(error?.message ?? "");
  });
}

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
