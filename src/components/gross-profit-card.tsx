import { Pill } from "@/components/status-badges";
import { formatMoney, formatPercent } from "@/lib/format";
import type { GrossProfit } from "@/lib/profit";

/** Owner-only dashboard card: gross profit over the last 7 days, per currency. */
export function GrossProfitCard({ profit }: { profit: GrossProfit }) {
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Gross Profit · 7 Days</h2>
        <Pill tone="amber" dot={false} className="rounded-md text-[11px]">
          OWNER ONLY
        </Pill>
      </div>
      {(["KHR", "USD"] as const)
        .filter((c) => profit[c].revenue > 0)
        .map((c) => (
          <div key={c} className="mb-2 flex items-baseline justify-between text-sm">
            <span className="text-muted-foreground">{c}</span>
            <span>
              <span className="num text-lg font-bold">{formatMoney(profit[c].revenue - profit[c].cost, c)}</span>
              <span className="ml-2 text-xs text-muted-foreground">
                {formatPercent(profit[c].revenue ? (profit[c].revenue - profit[c].cost) / profit[c].revenue : 0)} margin
              </span>
            </span>
          </div>
        ))}
      {profit.missingCosts ? <p className="text-xs text-amber-800">{profit.missingCosts} lines have no cost price yet.</p> : null}
      <p className="mt-2 text-xs text-muted-foreground">From product_costs, which only the owner can read.</p>
    </section>
  );
}
