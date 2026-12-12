import type { SupabaseClient } from "@supabase/supabase-js";
import type { CustomerOption, FacilityOption, ProductOption, TankOption } from "@/components/forms/types";
import type { Database } from "@/lib/database.types";
import { fetchTankLevels, type TankLevel } from "@/lib/data";

type DB = SupabaseClient<Database>;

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

/** Option lists for the movement, batch and order forms. */
export async function loadFormOptions(supabase: DB, opts: { withCustomers?: boolean } = {}) {
  const [facilitiesRes, productsRes, tankLevels, customersRes] = await Promise.all([
    supabase.from("facilities").select("id, code, name").eq("active", true).order("code"),
    supabase.from("products").select("id, sku, name_en, name_km, unit, currency, sell_price").eq("active", true).order("name_en"),
    fetchTankLevels(supabase),
    opts.withCustomers
      ? supabase.from("customers").select("id, name").eq("active", true).order("name")
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  const facilities: FacilityOption[] = (facilitiesRes.data ?? []).map((f) => ({ id: f.id, code: f.code, name: f.name }));
  const products: ProductOption[] = (productsRes.data ?? []).map((p) => ({
    id: p.id,
    sku: p.sku,
    nameEn: p.name_en,
    nameKm: p.name_km,
    unit: p.unit,
    currency: p.currency,
    price: Number(p.sell_price),
  }));
  const tanks: TankOption[] = tankLevels.map(toTankOption);
  const customers: CustomerOption[] = (customersRes.data ?? []).map((c) => ({ id: c.id, name: c.name }));
  return { facilities, products, tanks, customers, tankLevels };
}
