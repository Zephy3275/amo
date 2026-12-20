import type { TankLevel } from "@/lib/data";

// Stock per product and facility, from the tank levels. Used while tanks are
// hidden (FEATURES.tanks off): people see "Diesel at PP-REF", not tank codes.

export type ProductLevel = {
  key: string;
  facilityId: string;
  facilityCode: string;
  facilityName: string;
  /** null: tanks not assigned to a product ("General"). */
  productId: string | null;
  productName: string | null;
  productNameKm: string | null;
  volume: number;
  capacity: number;
  utilization: number;
  low: boolean;
};

/** Active tanks summed per facility and product, in facility then product order. */
export function stockByProduct(tanks: TankLevel[]): ProductLevel[] {
  const groups = new Map<string, ProductLevel & { lowLevel: number }>();
  for (const t of tanks) {
    if (!t.active) continue;
    const key = `${t.facilityId}:${t.productId ?? "general"}`;
    const g = groups.get(key) ?? {
      key,
      facilityId: t.facilityId,
      facilityCode: t.facilityCode,
      facilityName: t.facilityName,
      productId: t.productId,
      productName: t.productName,
      productNameKm: t.productNameKm,
      volume: 0,
      capacity: 0,
      lowLevel: 0,
      utilization: 0,
      low: false,
    };
    g.volume += t.volume;
    g.capacity += t.capacity;
    g.lowLevel += t.lowLevel;
    groups.set(key, g);
  }
  return [...groups.values()]
    .map(({ lowLevel, ...g }) => ({ ...g, utilization: g.capacity > 0 ? g.volume / g.capacity : 0, low: g.volume <= lowLevel }))
    .sort(
      (a, b) =>
        a.facilityCode.localeCompare(b.facilityCode) ||
        Number(a.productId === null) - Number(b.productId === null) ||
        (a.productName ?? "").localeCompare(b.productName ?? ""),
    );
}

type MovementPlace = { code: string; facility?: { code: string } | null } | null;

/**
 * Where a movement happened, for lists: tank codes while tanks are shown
 * ("PP-D01 → ·"); facility codes while hidden ("PP-REF", or "PP-REF → KD-STG"
 * for a transfer). Packaged stock has no tanks: its facility.
 */
export function movementRoute(
  m: { from_tank: MovementPlace; to_tank: MovementPlace; facility?: { code: string } | null },
  showTanks: boolean,
): string {
  if (showTanks) return `${m.from_tank?.code ?? "·"} → ${m.to_tank?.code ?? "·"}`;
  const from = m.from_tank?.facility?.code;
  const to = m.to_tank?.facility?.code;
  if (from && to && from !== to) return `${from} → ${to}`;
  return from ?? to ?? m.facility?.code ?? "·";
}
