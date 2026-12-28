// npm run seed:amo-demo   (development branch only: needs ALLOW_SEED=1)
//
// Adds AMO-style demo products next to the prototype catalogue, so the test
// site looks like the owner's business (PLAN2 Phase 7c): bottles sold
// singly or in boxes, a 5 L can, barrels whose price changes often, and two
// bottles sold in boxes only that get cheaper from 21 and from 51 boxes
// (Phase 8b). All prices are made up: this repo and the test site are public,
// so the owner's real price list never goes here.
// Owner-only cost prices too, for the profit and samples figures. Safe to
// re-run: whatever exists is left alone. Never run it on production.
import pg from "pg";
import { pgConnectionString } from "./lib/pg-connection.mjs";

if (process.env.ALLOW_SEED !== "1") {
  console.error("Refusing to seed: ALLOW_SEED=1 is not set. Seed only the development branch.");
  process.exit(1);
}
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL_UNPOOLED (or DATABASE_URL) in .env.local");
  process.exit(1);
}

// boxes: [bottles, box price (null = bottles x bottle price), lower prices as [from this many boxes, price]]
const PRODUCTS = [
  { sku: "AMO-P4T-1040-1L", en: "AMO Premium 4T 10W-40 1L", km: null, category: "Motorcycle", price: 0, litres: 1, cost: 2.9, boxesOnly: true, boxes: [[6, 25], [12, 50], [24, 100, [[21, 96], [51, 94]]]] },
  { sku: "AMO-P4T-1040-08", en: "AMO Premium 4T 10W-40 0.8L", km: null, category: "Motorcycle", price: 0, litres: 0.8, cost: 2.4, boxesOnly: true, boxes: [[6, 21], [12, 41], [24, 80, [[21, 77], [51, 75]]]] },
  { sku: "AMO-4T-1040-08", en: "AMO Super 4T 10W-40 0.8L", km: "ប្រេងម៉ាស៊ីនម៉ូតូ AMO Super 4T 10W-40 (0.8L)", category: "Motorcycle", price: 3.5, litres: 0.8, cost: 2.4, boxes: [[6, null], [8, null], [24, 80]] },
  { sku: "AMO-4T-1040-1L", en: "AMO Super 4T 10W-40 1L", km: "ប្រេងម៉ាស៊ីនម៉ូតូ AMO Super 4T 10W-40 (1L)", category: "Motorcycle", price: 4.2, litres: 1, cost: 2.9, boxes: [[6, null], [8, null], [24, 96]] },
  { sku: "AMO-HD-1540-5L", en: "AMO HD Diesel 15W-40 5L", km: "ប្រេងម៉ាស៊ីនរថយន្តធុនធ្ងន់ AMO 15W-40 (5L)", category: "Engine", price: 16, litres: 5, cost: 11, boxes: [[4, 60]] },
  { sku: "AMO-HD-1540-200", en: "AMO HD Diesel 15W-40 barrel 200L", km: "ប្រេងម៉ាស៊ីន AMO 15W-40 ធុង 200L", category: "Engine", price: 560, litres: 200, cost: 420, varies: true, boxes: [] },
  { sku: "AMO-HYD-68-200", en: "AMO Hydraulic Oil 68 barrel 200L", km: "ប្រេងហ៊ីដ្រូលិក AMO 68 ធុង 200L", category: "Hydraulic", price: 480, litres: 200, cost: 350, varies: true, boxes: [] },
];

const client = new pg.Client({ connectionString: pgConnectionString(url) });
await client.connect();
try {
  await client.query("begin");
  for (const p of PRODUCTS) {
    const inserted = await client.query(
      `insert into public.products (sku, name_en, name_km, category, unit, sell_price, currency, low_stock_at, pack_litres, price_varies, boxes_only)
       values ($1, $2, $3, $4, 'unit', $5, 'USD', 0, $6, $7, $8)
       on conflict (sku) do nothing
       returning id`,
      [p.sku, p.en, p.km, p.category, p.price, p.litres, Boolean(p.varies), Boolean(p.boxesOnly)],
    );
    const id = inserted.rows[0]?.id ?? (await client.query(`select id from public.products where sku = $1`, [p.sku])).rows[0].id;
    for (const [bottles, price, steps = []] of p.boxes) {
      await client.query(
        `insert into public.product_boxes (product_id, bottles, box_price) values ($1, $2, $3) on conflict (product_id, bottles) do nothing`,
        [id, bottles, price],
      );
      for (const [from, stepPrice] of steps) {
        await client.query(
          `insert into public.product_box_tiers (box_id, min_boxes, box_price)
           select b.id, $3, $4 from public.product_boxes b where b.product_id = $1 and b.bottles = $2
           on conflict (box_id, min_boxes) do nothing`,
          [id, bottles, from, stepPrice],
        );
      }
    }
    if (inserted.rows.length) {
      await client.query(`insert into public.product_costs (product_id, cost_price, currency) values ($1, $2, 'USD')`, [id, p.cost]);
    }
    console.log(`${inserted.rows.length ? "added " : "exists"} ${p.sku}  ${p.en}${p.boxes.length ? `  boxes ${p.boxes.map(([b]) => b).join("/")}` : ""}${p.varies ? "  (price changes often)" : ""}${p.boxesOnly ? "  (boxes only)" : ""}`);
  }
  await client.query("commit");
} catch (error) {
  await client.query("rollback");
  throw error;
} finally {
  await client.end();
}
