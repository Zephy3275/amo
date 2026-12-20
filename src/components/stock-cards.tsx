import { LevelBar } from "@/components/meters";
import { Pill } from "@/components/status-badges";
import { formatLitres, formatNumber, formatPercent } from "@/lib/format";
import type { ProductLevel } from "@/lib/stock";
import { cn } from "@/lib/utils";

/**
 * Litres per product at a facility, for staff screens while tanks are hidden
 * (FEATURES.tanks). Same look as the tank cards; works on a phone.
 */
export function StockCards({
  levels,
  locale,
  labels,
}: {
  levels: ProductLevel[];
  locale: string;
  labels: { low: string; general: string; free: (qty: string) => string };
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {levels.map((l) => {
        const khmer = locale === "km" && !!l.productNameKm;
        return (
          <div key={l.key} className={cn("rounded-2xl border bg-card p-5", l.low && "border-amber-300 bg-amber-50/40")}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <p className="min-w-0 truncate font-semibold" lang={khmer ? "km" : undefined}>
                {(khmer ? l.productNameKm : l.productName) ?? labels.general}
              </p>
              {l.low ? <Pill tone="amber">{labels.low.toUpperCase()}</Pill> : null}
            </div>
            <p className="num text-2xl font-bold">
              {formatNumber(l.volume)} <span className="text-base font-medium text-muted-foreground">/ {formatNumber(l.capacity)} L</span>
            </p>
            <LevelBar fraction={l.utilization} low={l.low} className="mt-3" />
            <div className="mt-2 flex justify-between text-xs text-muted-foreground">
              <span>{formatPercent(l.utilization)}</span>
              <span>{labels.free(formatLitres(Math.max(0, l.capacity - l.volume)))}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
