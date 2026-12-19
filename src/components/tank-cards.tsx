import { LevelBar } from "@/components/meters";
import { TankStatusBadge } from "@/components/status-badges";
import type { TankLevel } from "@/lib/data";
import { formatLitres, formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Big, glanceable tank cards for staff screens (works on a phone). */
export function TankCards({
  tanks,
  labels,
}: {
  tanks: TankLevel[];
  labels: { low: string; active: string; inactive: string; general: string; free: (qty: string) => string };
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {tanks.map((t) => (
        <div key={t.id} className={cn("rounded-2xl border bg-card p-5", t.low && t.active && "border-amber-300 bg-amber-50/40")}>
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-[13px] text-muted-foreground">{t.code}</p>
              <p className="truncate font-semibold">{t.name}</p>
              <p className="truncate text-sm text-muted-foreground" lang={t.productNameKm ? "km" : undefined}>
                {t.productNameKm ?? t.productName ?? labels.general}
              </p>
            </div>
            <TankStatusBadge low={t.low} active={t.active} labels={labels} />
          </div>
          <p className="num text-2xl font-bold">
            {formatNumber(t.volume)} <span className="text-base font-medium text-muted-foreground">/ {formatNumber(t.capacity)} L</span>
          </p>
          <LevelBar fraction={t.utilization} low={t.low} className="mt-3" />
          <div className="mt-2 flex justify-between text-xs text-muted-foreground">
            <span>{formatPercent(t.utilization)}</span>
            <span>{labels.free(formatLitres(Math.max(0, t.capacity - t.volume)))}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
