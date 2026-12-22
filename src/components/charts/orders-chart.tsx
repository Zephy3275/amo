"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatSold } from "@/lib/format";
import { AXIS_TICK, TooltipBox, ViewToggle, VIZ } from "./chart-kit";

export type OrdersPoint = { date: string; label: string; orders: number; litres: number; units: number };

/**
 * Orders confirmed per day. One series, so no legend; what the orders sold
 * (litres and units, never added) is in the tooltip and the table view.
 */
export function OrdersChart({ data }: { data: OrdersPoint[] }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const total = data.reduce((s, d) => s + d.orders, 0);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {total} {total === 1 ? "order" : "orders"} confirmed in 7 days
        </p>
        <ViewToggle view={view} onChange={setView} />
      </div>
      {view === "chart" ? (
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} barCategoryGap="28%" margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={VIZ.grid} />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: VIZ.axis }} tick={AXIS_TICK} />
              <YAxis tickLine={false} axisLine={false} tick={AXIS_TICK} width={32} allowDecimals={false} />
              <Tooltip
                cursor={{ fill: VIZ.cursor }}
                content={(p) => {
                  if (!p.active || !p.payload?.length) return null;
                  const point = p.payload[0]?.payload as OrdersPoint | undefined;
                  if (!point) return null;
                  return (
                    <TooltipBox
                      title={point.label}
                      rows={[
                        { color: VIZ.series1, label: "Orders", value: String(point.orders) },
                        { color: "transparent", label: "Sold", value: formatSold(point.litres, point.units) },
                      ]}
                    />
                  );
                }}
              />
              <Bar dataKey="orders" name="Orders" fill={VIZ.series1} radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
              <th className="py-2 font-semibold">Day</th>
              <th className="py-2 text-right font-semibold">Orders</th>
              <th className="py-2 text-right font-semibold">Sold</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.date} className="border-b last:border-0">
                <td className="py-2">{d.label}</td>
                <td className="num py-2 text-right">{d.orders}</td>
                <td className="num py-2 text-right">{formatSold(d.litres, d.units)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
