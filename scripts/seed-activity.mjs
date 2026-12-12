// Demo activity for OILY: opening stock, production, transfers, sales and
// payments over the last 30 days. Every number goes through the ledger, so
// the final tank levels equal the prototype screenshot (446,000 L in total)
// because they are the SUM of these movements, not because they are stored.
//
// `db` is a tiny adapter so the same logic runs against Supabase (seed.mjs)
// and against a local Postgres in tests:
//   db.all(table)                 -> rows[]
//   db.insert(table, row|rows)    -> inserted rows[] (with generated columns)
//   db.update(table, id, patch)   -> updated row
//
// Rows are inserted in chronological order because the database checks tank
// levels (never below 0, never above capacity) at insert time.

const DAY = 24 * 60 * 60 * 1000;
const KH_OFFSET = 7 * 60 * 60 * 1000; // Cambodia is UTC+7, no DST

export function khClock(now = new Date()) {
  const nowKh = new Date(now.getTime() + KH_OFFSET);
  const y = nowKh.getUTCFullYear();
  const m = nowKh.getUTCMonth();
  const d = nowKh.getUTCDate();
  return {
    /** ISO timestamp for hh:mm Cambodia time, `daysAgo` days ago (never in the future). */
    at(daysAgo, hh = 9, mm = 0) {
      const t = Date.UTC(y, m, d - daysAgo, hh, mm) - KH_OFFSET;
      return new Date(Math.min(t, now.getTime() - 5 * 60 * 1000)).toISOString();
    },
    /** YYYY-MM-DD Cambodia date `daysAgo` days ago (negative = future). */
    date(daysAgo) {
      return new Date(Date.UTC(y, m, d - daysAgo)).toISOString().slice(0, 10);
    },
  };
}

function index(rows, key) {
  return Object.fromEntries(rows.map((r) => [r[key], r]));
}

export async function seedActivity(db, { users, now = new Date(), log = () => {} }) {
  const facilities = index(await db.all("facilities"), "code");
  const products = index(await db.all("products"), "sku");
  const tanks = index(await db.all("tanks"), "code");
  const customers = index(await db.all("customers"), "name");
  const T = khClock(now);

  const need = (map, key, label) => {
    if (!map[key]) throw new Error(`Seed: missing ${label} "${key}". Did seed.sql run?`);
    return map[key];
  };
  const P = (sku) => need(products, sku, "product");
  const K = (code) => need(tanks, code, "tank");
  const F = (code) => need(facilities, code, "facility");
  const C = (name) => need(customers, name, "customer");

  const move = async (m) => {
    const [row] = await db.insert("stock_movements", m);
    return row;
  };

  // ---------------------------------------------------------------- D-30
  // Opening balances, back-calculated so today's levels match the prototype.
  const opening = [
    ["KD-FRZ", "DSL", 10000],
    ["KD-D01", "DSL", 113000],
    ["KD-L001", "GO-75W90-BLK", 19500],
    ["SR-E01", "EO-5W30-BLK", 17900],
    ["SR-E02", "EO-10W40-BLK", 42000],
    ["PP-D01", "DSL", 70500],
    ["PP-P01", "PET92", 40200],
    ["PP-P95", "PET95", 77000],
  ];
  for (const [code, sku, qty] of opening) {
    await move({
      type: "IN", product_id: P(sku).id, to_tank_id: K(code).id, facility_id: K(code).facility_id,
      qty, reason: "Opening stock", created_by: users.owner, created_at: T.at(30, 8),
    });
  }
  // Packaged lubricants are counted in units at the Phnom Penh sales point.
  const packagedOpening = [
    ["MO-10W30-1L", 60], ["EO-10W40-1L", 64], ["DO-15W40-4L", 28],
    ["EO-5W30-1L", 28], ["GO-75W90-1L", 30], ["BF-DOT4-500", 54],
  ];
  for (const [sku, qty] of packagedOpening) {
    await move({
      type: "IN", product_id: P(sku).id, facility_id: F("PP-REF").id,
      qty, reason: "Opening stock count", created_by: users.owner, created_at: T.at(30, 8, 30),
    });
  }
  log("opening stock");

  // A sale: draft -> lines (price copied by trigger) -> confirmed + OUT moves -> payments.
  const sale = async ({ customer, facility, currency, lines, by, at, confirm = true, dueDate, payments = [], notes }) => {
    const [order] = await db.insert("orders", {
      customer_id: C(customer).id, facility_id: F(facility).id, currency,
      created_by: by, created_at: at, notes: notes ?? null,
    });
    await db.insert("order_items", lines.map((l) => ({
      order_id: order.id, product_id: P(l.sku).id, tank_id: l.tank ? K(l.tank).id : null, qty: l.qty,
    })));
    if (!confirm) return order;
    const confirmed = await db.update("orders", order.id, {
      status: "confirmed", confirmed_at: at, due_date: dueDate,
    });
    for (const l of lines) {
      await move({
        type: "OUT", product_id: P(l.sku).id, from_tank_id: l.tank ? K(l.tank).id : null,
        facility_id: F(facility).id, qty: l.qty, reason: `Sale ${confirmed.code}`,
        order_id: order.id, created_by: by, created_at: at,
      });
    }
    for (const p of payments) {
      await db.insert("payments", {
        order_id: order.id, amount: p.amount, currency, method: p.method,
        reference: p.reference ?? null, paid_at: p.at, received_by: p.by ?? by,
      });
    }
    return confirmed;
  };

  // ---------------------------------------------------------------- D-19
  // 7-day terms, only partly paid -> overdue by 12 days today.
  await sale({
    customer: "Brasith Transport", facility: "PP-REF", currency: "KHR", by: users.sales,
    at: T.at(19, 10), dueDate: T.date(12),
    lines: [{ sku: "PET92", tank: "PP-P01", qty: 5000 }],
    payments: [{ amount: 5000000, method: "cash", at: T.at(15, 11) }],
  });

  // ---------------------------------------------------------------- D-12
  const batch = async (b) => {
    const [row] = await db.insert("production_batches", {
      facility_id: F(b.facility).id, product_id: P(b.sku).id, output_tank_id: K(b.tank).id,
      target_qty: b.target, scheduled_for: b.scheduledFor, supervisor_id: users.ops, created_at: b.createdAt,
    });
    return row;
  };
  const b1 = await batch({ facility: "PP-REF", sku: "DSL", tank: "PP-D01", target: 50000, scheduledFor: T.date(8), createdAt: T.at(12, 9) });
  const b2 = await batch({ facility: "PP-REF", sku: "PET92", tank: "PP-P01", target: 30000, scheduledFor: T.date(7), createdAt: T.at(12, 9, 5) });
  const b3 = await batch({ facility: "SR-BLND", sku: "EO-5W30-BLK", tank: "SR-E01", target: 20000, scheduledFor: T.date(6), createdAt: T.at(12, 9, 10) });
  log("batches scheduled");

  // ---------------------------------------------------------------- D-9
  await move({
    type: "TRANSFER", product_id: P("DSL").id, from_tank_id: K("PP-D01").id, to_tank_id: K("KD-D01").id,
    facility_id: K("PP-D01").facility_id, qty: 15000, reason: "Restock Kandal terminal",
    created_by: users.ops, created_at: T.at(9, 14),
  });

  // ---------------------------------------------------------------- D-8
  await sale({
    customer: "Angkor Petro Station", facility: "PP-REF", currency: "KHR", by: users.sales,
    at: T.at(8, 9), dueDate: T.date(8),
    lines: [{ sku: "DSL", tank: "PP-D01", qty: 10000 }],
    payments: [{ amount: 42000000, method: "bank_transfer", reference: "ABA-778812", at: T.at(8, 15) }],
  });

  // ---------------------------------------------------------------- D-7
  const complete = async (b, actual, at) => {
    await db.update("production_batches", b.id, { status: "completed", actual_qty: actual, completed_at: at });
    await move({
      type: "IN", product_id: b.product_id, to_tank_id: b.output_tank_id, facility_id: b.facility_id,
      qty: actual, reason: `Production ${b.code}`, batch_id: b.id, created_by: users.ops, created_at: at,
    });
  };
  await complete(b1, 48500, T.at(7, 17));
  await complete(b2, 29800, T.at(7, 17, 30));

  // ---------------------------------------------------------------- D-6
  await sale({
    customer: "Mekong Logistics Co., Ltd.", facility: "KD-STG", currency: "KHR", by: users.manager,
    at: T.at(6, 10), dueDate: T.date(6),
    lines: [{ sku: "DSL", tank: "KD-D01", qty: 8000 }],
    payments: [{ amount: 33600000, method: "khqr", reference: "KHQR-55120931", at: T.at(6, 10, 20) }],
  });
  await complete(b3, 20500, T.at(6, 16));
  log("production completed");

  // ---------------------------------------------------------------- D-5
  await sale({
    customer: "Lucky Auto Parts", facility: "PP-REF", currency: "USD", by: users.sales,
    at: T.at(5, 11), dueDate: T.date(5),
    lines: [{ sku: "EO-10W40-1L", qty: 24 }, { sku: "DO-15W40-4L", qty: 12 }],
    payments: [{ amount: 264, method: "cash", at: T.at(5, 11, 10) }],
  });

  // ---------------------------------------------------------------- D-4
  // 14-day terms, partly paid, not yet due -> "Partial".
  await sale({
    customer: "សុខា យានដ្ឋាន (Sokha Garage)", facility: "SR-BLND", currency: "USD", by: users.manager,
    at: T.at(4, 9, 30), dueDate: T.date(-10),
    lines: [{ sku: "EO-5W30-BLK", tank: "SR-E01", qty: 400 }],
    payments: [{ amount: 600, method: "cash", at: T.at(4, 9, 45) }],
  });
  await sale({
    customer: "Lucky Auto Parts", facility: "KD-STG", currency: "USD", by: users.manager,
    at: T.at(4, 13), dueDate: T.date(4),
    lines: [{ sku: "GO-75W90-BLK", tank: "KD-L001", qty: 1000 }],
    payments: [{ amount: 4800, method: "bank_transfer", reference: "ACLEDA-30091", at: T.at(3, 10) }],
  });

  // ---------------------------------------------------------------- D-3
  await move({
    type: "ADJUSTMENT", product_id: P("DSL").id, from_tank_id: K("KD-FRZ").id,
    facility_id: K("KD-FRZ").facility_id, qty: 500, reason: "Dip reading correction (evaporation)",
    created_by: users.manager, created_at: T.at(3, 15),
  });

  // ---------------------------------------------------------------- D-2
  const b4 = await batch({ facility: "PP-REF", sku: "DSL", tank: "PP-D01", target: 15000, scheduledFor: T.date(1), createdAt: T.at(2, 10) });
  await sale({
    customer: "Mekong Logistics Co., Ltd.", facility: "PP-REF", currency: "KHR", by: users.sales,
    at: T.at(2, 11), dueDate: T.date(2),
    lines: [{ sku: "DSL", tank: "PP-D01", qty: 12000 }],
    payments: [{ amount: 50400000, method: "bank_transfer", reference: "ABA-781190", at: T.at(2, 16) }],
  });

  // ---------------------------------------------------------------- D-1
  await db.update("production_batches", b4.id, { status: "in_progress" });
  await batch({ facility: "SR-BLND", sku: "EO-10W40-BLK", tank: "SR-E02", target: 6000, scheduledFor: T.date(-2), createdAt: T.at(1, 9) });
  await batch({ facility: "PP-REF", sku: "PET95", tank: "PP-P95", target: 8000, scheduledFor: T.date(-3), createdAt: T.at(1, 9, 5) });

  // ---------------------------------------------------------------- today
  await sale({
    customer: "Angkor Petro Station", facility: "PP-REF", currency: "KHR", by: users.sales,
    at: T.at(0, 8, 30), dueDate: T.date(0),
    lines: [{ sku: "PET95", tank: "PP-P95", qty: 6000 }],
    payments: [{ amount: 27300000, method: "bank_transfer", reference: "ABA-790004", at: T.at(0, 9) }],
  });
  // Not paid yet, due today -> "Unpaid" (not overdue).
  await sale({
    customer: "Walk-in customer", facility: "PP-REF", currency: "USD", by: users.sales,
    at: T.at(0, 9, 15), dueDate: T.date(0),
    lines: [{ sku: "BF-DOT4-500", qty: 6 }, { sku: "EO-5W30-1L", qty: 4 }],
  });
  // A draft that has not been confirmed: no stock has moved.
  await sale({
    customer: "សុខា យានដ្ឋាន (Sokha Garage)", facility: "SR-BLND", currency: "USD", by: users.manager,
    at: T.at(0, 9, 40), confirm: false, notes: "Waiting for the customer to confirm quantity",
    lines: [{ sku: "EO-10W40-BLK", tank: "SR-E02", qty: 200 }],
  });
  log("orders and payments");
}
