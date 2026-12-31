import type { DB } from "@/lib/db/server";

// SERVER ONLY. The database's switches (public.app_settings, one row; the
// owner changes them, everyone internal reads them).

export type AppSettings = {
  /** Confirming an order takes the stock out; litre lines need a tank (Phase 7b switch). */
  trackStock: boolean;
  /** Where owner and manager orders go when no facility is given (null: first active facility). */
  defaultFacilityId: string | null;
  /** Managers see the customers the owner looks after herself, with their orders (Phase 8d switch, off). */
  managersSeeOwnerCustomers: boolean;
};

/** Throws when the settings cannot be read, so callers never guess the switch. */
export async function fetchSettings(db: DB): Promise<AppSettings> {
  const { data, error } = await db.from("app_settings").select("track_stock, default_facility_id, managers_see_owner_customers").maybeSingle();
  if (error) throw new Error(`app_settings: ${error.message}`);
  return {
    trackStock: data?.track_stock ?? false,
    defaultFacilityId: data?.default_facility_id ?? null,
    managersSeeOwnerCustomers: data?.managers_see_owner_customers ?? false,
  };
}
