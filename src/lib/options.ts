import type { DB } from "@/lib/db/server";
import type { CustomerOption, FacilityOption, ProductOption, StockOption, TankOption } from "@/components/forms/types";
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

/** Owner and manager: who can look after a customer (active owners, managers and salespeople). */
export async function loadSalespeople(db: DB): Promise<{ id: string; name: string }[]> {
  const { data } = await db
    .from("profiles")
    .select("id, full_name, role")
    .eq("active", true)
    .in("role", ["owner", "manager", "staff_sales"])
    .order("full_name");
  return (data ?? []).map((p) => ({ id: p.id, name: p.full_name }));
}

/**
 * Option lists for the movement, batch and order forms (plus the current
 * exchange rate and stock). withStock: false skips the tank and stock reads
 * (empty lists), for screens that don't show stock (FEATURES.stock off).
 */
export async function loadFormOptions(db: DB, opts: { withCustomers?: boolean; withStock?: boolean } = {}) {
  const withStock = opts.withStock ?? true;
  const [facilitiesRes, productsRes, boxesRes, tankLevels, productStock, customersRes, rateRes] = await Promise.all([
    db.from("facilities").select("id, code, name").eq("active", true).order("code"),
    db
      .from("products")
      .select("id, sku, name_en, name_km, category, unit, currency, sell_price, pack_litres, price_varies")
      .eq("active", true)
      .order("name_en"),
    db.from("product_boxes").select("product_id, bottles, box_price").eq("active", true).order("bottles"),
    withStock ? fetchTankLevels(db) : Promise.resolve([]),
    withStock ? fetchProductStock(db) : Promise.resolve({ total: new Map<string, number>(), byFacility: new Map<string, { facilityId: string; qty: number }[]>() }),
    opts.withCustomers
      ? db.from("customers").select("id, name, phone, type, area, salesperson_id").eq("active", true).order("name")
      : Promise.resolve({
          data: [] as { id: string; name: string; phone: string | null; type: string; area: string | null; salesperson_id: string | null }[],
        }),
    db.from("exchange_rates").select("khr_per_usd").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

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
    boxes: (boxesRes.data ?? [])
      .filter((b) => b.product_id === p.id)
      .map((b) => ({ bottles: b.bottles, price: b.box_price == null ? null : Number(b.box_price) })),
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
  }));
  /** Riel per dollar for new orders; null until the owner or manager sets one. */
  const khrPerUsd = rateRes.data ? Number(rateRes.data.khr_per_usd) : null;
  return { facilities, products, tanks, stock, customers, tankLevels, khrPerUsd };
}
