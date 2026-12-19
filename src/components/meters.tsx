import { cn } from "@/lib/utils";

// Meters (dataviz): the fill carries state, the track is a lighter step of
// the same ramp. Blue when normal, amber when at/below the low level; the
// "LOW" word always sits next to it, so color never carries meaning alone.

export function UtilizationBar({
  fraction,
  low = false,
  className,
  showLabel = true,
}: {
  fraction: number;
  low?: boolean;
  className?: string;
  showLabel?: boolean;
}) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return (
    <div className={cn("flex flex-col items-center gap-1", className)}>
      <div
        className={cn("h-2 w-14 overflow-hidden rounded-full", low ? "bg-meter-low-track" : "bg-meter-track")}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct * 100)}
        aria-label="Utilization"
      >
        <div className={cn("h-full rounded-full", low ? "bg-meter-low" : "bg-meter")} style={{ width: `${Math.max(pct * 100, pct > 0 ? 4 : 0)}%` }} />
      </div>
      {showLabel ? <span className="num text-[11px] font-medium text-muted-foreground">{Math.round(pct * 100)}%</span> : null}
    </div>
  );
}

export function LevelBar({ fraction, low = false, className }: { fraction: number; low?: boolean; className?: string }) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return (
    <div className={cn("h-2.5 w-full overflow-hidden rounded-full", low ? "bg-meter-low-track" : "bg-meter-track", className)}>
      <div className={cn("h-full rounded-full", low ? "bg-meter-low" : "bg-meter")} style={{ width: `${pct * 100}%` }} />
    </div>
  );
}

/** Ring gauge used on the facilities page (one value, so not a pie). */
export function CapacityRing({ fraction, size = 44 }: { fraction: number; size?: number }) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  const stroke = 4;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-meter-track" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c * pct} ${c}`}
          className="stroke-meter"
        />
      </svg>
      <span className="num absolute inset-0 grid place-items-center text-[10px] font-semibold">{Math.round(pct * 100)}%</span>
    </div>
  );
}
