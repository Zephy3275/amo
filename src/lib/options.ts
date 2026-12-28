import type { DB } from "@/lib/db/server";
import type { BoxOption, CustomerOption, FacilityOption, ProductOption, Salesperson, StockOption, TankOption } from "@/components/forms/types";
import type { CustomerRow } from "@/components/forms/customer-dialog";
import { fetchProductStock, fetchTankLevels, type TankLevel } from "@/lib/data";

export function toTankOption(t: TankLevel): TankOption {
  return {
    id: t.id,
    code: t.code,
    name: t.name,
    facilityId: t.facilityId,
    productId: t.productId,
    volume: t.volume,
    capacity: t.capacity,
    active: t.active,
  };
}

/**
 * The box sizes each product is sold in, smallest first, with their lower
 * prices from a number of boxes. Throws when they can't be read: a screen
 * without them would show wrong prices.
 */
export async function fetchProductBoxes(db: DB): Promise<Map<string, BoxOption[]>> {
  const { data, error } = await db
    .from("product_boxes")
    .select("product_id, bottles, box_price, tiers:product_box_tiers(min_boxes, box_price)")
    .eq("active", true)
    .eq("tiers.active", true)
    .order("bottles");
  if (error) throw new Error(`product_boxes: ${error.message}`);
  const byProduct = new Map<string, BoxOption[]>();
  for (const b of data ?? []) {
    const list = byProduct.get(b.product_id) ?? [];
    list.push({
      bottles: b.bottles,
      price: b.box_price == null ? null : Number(b.box_price),
      tiers: b.tiers.map((t) => ({ from: t.min_boxes, price: Number(t.box_price) })).sort((x, y) => x.from - y.from),
    });
    byProduct.set(b.product_id, list);
  }
  return byProduct;
}

const CUSTOMER_COLUMNS =
  "id, name, phone, type, terms_days, notes, active, area, address, map_url, salesperson_id, for_everyone, shares:customer_shares(salesperson_id)";

/** Customers with everything their form needs, by name. RLS decides which: sales staff get their own, shared ones and the walk-in. */
export async function fetchCustomers(db: DB): Promise<CustomerRow[]> {
  const { data, error } = await db.from("customers").select(CUSTOMER_COLUMNS).eq("shares.active", true).order("name");
  if (error) throw new Error(`customers: ${error.message}`);
  return data.map((c) => ({
    id: c.id,
    name: c.name,
    phone: c.phone,
    type: c.type,
    termsDays: c.terms_days,
    notes: c.notes,
    active: c.active,
    area: c.area,
    address: c.address,
    mapUrl: c.map_url,
    salespersonId: c.salesperson_id,
    sharedWith: c.shares.map((s) => s.salesperson_id),
    forEveryone: c.for_everyone,
  }));
}

/** Who can look after a customer: active owners, managers and salespeople. Sales staff may read these names too. */
export async function loadSalespeople(db: DB): Promise<Salesperson[]> {
  const { data, error } = await db.rpc("salespeople_names");
  if (error) throw new Error(`salespeople_names: ${error.message}`);
  return (data ?? []).map((p) => ({ id: p.id, name: p.full_name, role: p.role as Salesperson["role"] }));
}

/**
 * Option lists for the movement, batch and order forms (plus the current
 * exchange rate and stock). withStock: false skips the tank and stock reads
 * (empty lists), for screens that don't show stock (FEATURES.stock off).
 * Throws when the products or customers can't be read: an empty list would
 * look as if there were none.
 */
export async function loadFormOptions(db: DB, opts: { withCustomers?: boolean; withStock?: boolean } = {}) {
  const withStock = opts.withStock ?? true;
  const [facilitiesRes, productsRes, boxes, tankLevels, productStock, customersRes, rateRes] = await Promise.all([
    db.from("facilities").select("id, code, name").eq("active", true).order("code"),
    db
      .from("products")
      .select("id, sku, name_en, name_km, category, unit, currency, sell_price, pack_litres, price_varies, boxes_only")
      .eq("active", true)
      .order("name_en"),
    fetchProductBoxes(db),
    withStock ? fetchTankLevels(db) : Promise.resolve([]),
    withStock ? fetchProductStock(db) : Promise.resolve({ total: new Map<string, number>(), byFacility: new Map<string, { facilityId: string; qty: number }[]>() }),
    opts.withCustomers
      ? db
          .from("customers")
          .select("id, name, phone, type, area, salesperson_id, for_everyone, shares:customer_shares(salesperson_id)")
          .eq("active", true)
          .eq("shares.active", true)
          .order("name")
      : Promise.resolve({ data: [], error: null }),
    db.from("exchange_rates").select("khr_per_usd").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  if (productsRes.error) throw new Error(`products: ${productsRes.error.message}`);
  if (customersRes.error) throw new Error(`customers: ${customersRes.error.message}`);

  const facilities: FacilityOption[] = (facilitiesRes.data ?? []).map((f) => ({ id: f.id, code: f.code, name: f.name }));
  const products: ProductOption[] = (productsRes.data ?? []).map((p) => ({
    id: p.id,
    sku: p.sku,
    nameEn: p.name_en,
    nameKm: p.name_km,
    category: p.category,
    unit: p.unit,
    currency: p.currency,
    price: Number(p.sell_price),
    packLitres: p.pack_litres == null ? null : Number(p.pack_litres),
    priceVaries: p.price_varies,
    boxesOnly: p.boxes_only,
    boxes: boxes.get(p.id) ?? [],
  }));
  const tanks: TankOption[] = tankLevels.map(toTankOption);
  const stock: StockOption[] = [...productStock.byFacility].flatMap(([productId, list]) =>
    list.map((s) => ({ productId, facilityId: s.facilityId, qty: s.qty })),
  );
  const customers: CustomerOption[] = (customersRes.data ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    phone: c.phone,
    type: c.type,
    area: c.area,
    salespersonId: c.salesperson_id,
    sharedWith: c.shares.map((s) => s.salesperson_id),
    forEveryone: c.for_everyone,
  }));
  /** Riel per dollar for new orders; null until the owner or manager sets one. */
  const khrPerUsd = rateRes.data ? Number(rateRes.data.khr_per_usd) : null;
  return { facilities, products, tanks, stock, customers, tankLevels, khrPerUsd };
}
