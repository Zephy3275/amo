"use client";

import { cn } from "@/lib/utils";

// Shared chart tokens (dataviz reference palette, validated for light mode:
// slot 1 blue + slot 2 orange pass CVD/normal-vision checks; orange is below
// 3:1 on white, so every chart ships a table view as relief).
export const VIZ = {
  series1: "#257de0",
  series2: "#f47230",
  grid: "#e7e7e7",
  axis: "#c2c2c2",
  ink2: "#666666",
  cursor: "rgba(11,11,11,0.04)",
} as const;

export const AXIS_TICK = { fill: VIZ.ink2, fontSize: 12 } as const;

export function ViewToggle({ view, onChange }: { view: "chart" | "table"; onChange: (v: "chart" | "table") => void }) {
  return (
    <div className="inline-flex rounded-lg border bg-white p-0.5 text-xs" role="group" aria-label="View">
      {(["chart", "table"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => onChange(v)}
          className={cn(
            "rounded-md px-2.5 py-1 font-medium capitalize",
            view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

export function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="size-2.5 rounded-[3px]" style={{ background: color }} aria-hidden />
      {label}
    </span>
  );
}

export function TooltipBox({ title, rows }: { title: string; rows: { color: string; label: string; value: string }[] }) {
  return (
    <div className="min-w-40 rounded-lg border bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1.5 font-semibold text-foreground">{title}</p>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center justify-between gap-4 py-0.5">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full" style={{ background: r.color }} aria-hidden />
            {r.label}
          </span>
          <span className="num font-semibold text-foreground">{r.value}</span>
        </div>
      ))}
    </div>
  );
}
