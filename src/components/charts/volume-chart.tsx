"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatCompact, formatLitres } from "@/lib/format";
import { AXIS_TICK, LegendItem, TooltipBox, ViewToggle, VIZ } from "./chart-kit";

export type VolumePoint = { date: string; label: string; sold: number; received: number };

/** Litres sold vs received per day (both litres: one shared axis). */
export function VolumeChart({ data }: { data: VolumePoint[] }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const totalSold = data.reduce((s, d) => s + d.sold, 0);
  const totalIn = data.reduce((s, d) => s + d.received, 0);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <LegendItem color={VIZ.series1} label={`Sold · ${formatLitres(totalSold)}`} />
          <LegendItem color={VIZ.series2} label={`Received · ${formatLitres(totalIn)}`} />
        </div>
        <ViewToggle view={view} onChange={setView} />
      </div>
      {view === "chart" ? (
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={VIZ.grid} />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: VIZ.axis }} tick={AXIS_TICK} />
              <YAxis
                tickLine={false}
                axisLine={false}
                tick={AXIS_TICK}
                width={48}
                allowDecimals={false}
                tickFormatter={(v: number) => (v >= 10000 ? formatCompact(v) : v.toLocaleString("en-US"))}
              />
              <Tooltip
                cursor={{ fill: VIZ.cursor }}
                content={(p) => {
                  if (!p.active || !p.payload?.length) return null;
                  const point = p.payload[0]?.payload as VolumePoint | undefined;
                  if (!point) return null;
                  return (
                    <TooltipBox
                      title={point.label}
                      rows={[
                        { color: VIZ.series1, label: "Sold", value: formatLitres(point.sold) },
                        { color: VIZ.series2, label: "Received", value: formatLitres(point.received) },
                      ]}
                    />
                  );
                }}
              />
              <Bar dataKey="sold" name="Sold" fill={VIZ.series1} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
              <Bar dataKey="received" name="Received" fill={VIZ.series2} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
              <th className="py-2 font-semibold">Day</th>
              <th className="py-2 text-right font-semibold">Sold</th>
              <th className="py-2 text-right font-semibold">Received</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.date} className="border-b last:border-0">
                <td className="py-2">{d.label}</td>
                <td className="num py-2 text-right">{formatLitres(d.sold)}</td>
                <td className="num py-2 text-right">{formatLitres(d.received)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
