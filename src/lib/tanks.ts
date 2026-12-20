import { fetchTankLevels, type TankLevel } from "@/lib/data";
import type { DB } from "@/lib/db/server";
import { FEATURES } from "@/lib/features";
import { formatLitres } from "@/lib/format";

// SERVER ONLY. Tanks behind the scenes (FEATURES.tanks off, PLAN2 Phase 7):
// the forms send a product and a facility, and the server picks the tank.
// Only active tanks dedicated to the product count (a "General" tank could
// hold anything). Litres leave the fullest tank and arrive in the emptiest;
// with one tank per product and facility, the normal set-up, that is simply
// that tank. The database still checks every line and movement.

export type TankPick = { ok: true; tankId: string } | { ok: false; error: string };

/** One per request: tank levels are read once per facility. */
export function tankPicker(db: DB) {
  const byFacility = new Map<string, Promise<TankLevel[]>>();
  const tanksAt = (facilityId: string) => {
    let tanks = byFacility.get(facilityId);
    if (!tanks) {
      tanks = fetchTankLevels(db, { facilityId });
      byFacility.set(facilityId, tanks);
    }
    return tanks;
  };

  return {
    async pick(args: { facilityId: string; productId: string; productName: string; direction: "out" | "in" }): Promise<TankPick> {
      let tanks: TankLevel[];
      try {
        tanks = await tanksAt(args.facilityId);
      } catch {
        return { ok: false, error: "Could not read the stock levels. Please try again." };
      }
      const candidates = tanks.filter((t) => t.active && t.productId === args.productId);
      if (candidates.length === 0) {
        const { data: facility } = await db.from("facilities").select("code").eq("id", args.facilityId).maybeSingle();
        return { ok: false, error: `No tank is set up for ${args.productName} at ${facility?.code ?? "this facility"}.` };
      }
      const room = (t: TankLevel) => (args.direction === "out" ? t.volume : t.capacity - t.volume);
      return { ok: true, tankId: candidates.reduce((best, t) => (room(t) > room(best) ? t : best)).id };
    },

    /** Every tank looked at so far, to describe database errors without tank codes. */
    async seen(): Promise<TankLevel[]> {
      const lists = await Promise.allSettled(byFacility.values());
      return lists.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    },
  };
}

const NOT_ENOUGH = /^Not enough stock in tank (\S+): ([\d.]+) L available, ([\d.]+) L requested$/;
const OVERFLOW = /^Tank (\S+) would overflow: ([\d.]+) L free, ([\d.]+) L requested$/;

/** The database's level checks name the tank; while tanks are hidden, say product and facility instead. */
export function explainStockError(message: string, tanks: TankLevel[]): string {
  if (FEATURES.tanks) return message;
  const short = NOT_ENOUGH.exec(message);
  const full = short ? null : OVERFLOW.exec(message);
  const m = short ?? full;
  const tank = m ? tanks.find((t) => t.code === m[1]) : undefined;
  if (!m || !tank) return message;
  const what = tank.productName ?? "stock";
  const [, , qty, requested] = m;
  return short
    ? `Not enough ${what} at ${tank.facilityCode}: ${formatLitres(Number(qty))} available, ${formatLitres(Number(requested))} requested`
    : `Not enough room for ${what} at ${tank.facilityCode}: ${formatLitres(Number(qty))} free, ${formatLitres(Number(requested))} requested`;
}
