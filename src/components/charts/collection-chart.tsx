"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { type Currency, formatMoney, formatMoneyCompact } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AXIS_TICK, TooltipBox, ViewToggle, VIZ } from "./chart-kit";

export type CollectionPoint = { date: string; label: string; KHR: number; USD: number };

/**
 * Money collected per day. KHR and USD are never added together and live on
 * different scales, so the reader picks one currency (one series, one axis).
 */
export function CollectionChart({ data }: { data: CollectionPoint[] }) {
  const totals = { KHR: data.reduce((s, d) => s + d.KHR, 0), USD: data.reduce((s, d) => s + d.USD, 0) };
  const [currency, setCurrency] = useState<Currency>(totals.KHR === 0 && totals.USD > 0 ? "USD" : "KHR");
  const [view, setView] = useState<"chart" | "table">("chart");
  const empty = totals[currency] === 0;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border bg-white p-0.5 text-xs" role="group" aria-label="Currency">
          {(["KHR", "USD"] as const).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={currency === c}
              onClick={() => setCurrency(c)}
              className={cn(
                "rounded-md px-2.5 py-1 font-medium",
                currency === c ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {c} · {formatMoney(totals[c], c)}
            </button>
          ))}
        </div>
        <ViewToggle view={view} onChange={setView} />
      </div>
      {empty ? (
        <div className="grid h-64 place-items-center text-sm text-muted-foreground">No {currency} payments in the last 14 days</div>
      ) : view === "chart" ? (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} barCategoryGap="30%" margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={VIZ.grid} />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: VIZ.axis }} tick={AXIS_TICK} interval="preserveStartEnd" minTickGap={12} />
              <YAxis
                tickLine={false}
                axisLine={false}
                tick={AXIS_TICK}
                width={60}
                tickFormatter={(v: number) => formatMoneyCompact(v, currency)}
              />
              <Tooltip
                cursor={{ fill: VIZ.cursor }}
                content={(p) => {
                  if (!p.active || !p.payload?.length) return null;
                  const point = p.payload[0]?.payload as CollectionPoint | undefined;
                  if (!point) return null;
                  return <TooltipBox title={point.label} rows={[{ color: VIZ.series1, label: "Collected", value: formatMoney(point[currency], currency) }]} />;
                }}
              />
              <Bar dataKey={currency} fill={VIZ.series1} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                <th className="py-2 font-semibold">Day</th>
                <th className="py-2 text-right font-semibold">Collected ({currency})</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.date} className="border-b last:border-0">
                  <td className="py-2">{d.label}</td>
                  <td className="num py-2 text-right">{formatMoney(d[currency], currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
