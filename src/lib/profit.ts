import type { DB } from "@/lib/db/server";
import { type Currency, khDateOf, priceIn } from "@/lib/format";

// SERVER ONLY. Owner-only figures (product_costs is readable by the owner alone).

export type GrossProfit = Record<Currency, { revenue: number; cost: number }> & {
  missingCosts: number;
  /** What the free samples cost (already inside cost), per order currency. */
  samplesCost: Record<Currency, number>;
};

/** Owner only: revenue minus cost for confirmed lines in the period (same currency only). Costs are per piece: a box line costs its bottles; a free sample costs its pieces and earns nothing. */
export async function ownerGrossProfit(db: DB, since: string): Promise<GrossProfit> {
  const [itemsRes, costsRes] = await Promise.all([
    db
      .from("order_items")
      .select("qty, pack_size, is_sample, line_total, product_id, ord:orders!inner(currency, confirmed_at, status, khr_per_usd)")
      .gte("ord.confirmed_at", since)
      .in("ord.status", ["confirmed", "delivered"]),
    db.from("product_costs").select("product_id, cost_price, currency, effective_from").order("effective_from", { ascending: false }),
  ]);
  const costs = costsRes.data ?? [];
  const result: GrossProfit = {
    KHR: { revenue: 0, cost: 0 },
    USD: { revenue: 0, cost: 0 },
    missingCosts: 0,
    samplesCost: { KHR: 0, USD: 0 },
  };
  for (const item of itemsRes.data ?? []) {
    const order = item.ord;
    if (!order?.confirmed_at) continue;
    const day = khDateOf(order.confirmed_at);
    // Latest cost on that day, converted at the order's own rate when the
    // product was sold in the other currency.
    const cost = costs.find((c) => c.product_id === item.product_id && c.effective_from <= day);
    const rate = order.khr_per_usd == null ? null : Number(order.khr_per_usd);
    const unitCost = cost ? priceIn(Number(cost.cost_price), cost.currency, order.currency, rate) : null;
    if (unitCost === null) {
      result.missingCosts += 1;
      continue;
    }
    const pieceCost = Number(item.qty) * item.pack_size * unitCost;
    result[order.currency].revenue += Number(item.line_total ?? 0);
    result[order.currency].cost += pieceCost;
    if (item.is_sample) result.samplesCost[order.currency] += pieceCost;
  }
  return result;
}
