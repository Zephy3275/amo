import { BanknoteIcon, BoxIcon, ClipboardListIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { type OrdersPoint, OrdersChart } from "@/components/charts/orders-chart";
import { GrossProfitCard } from "@/components/gross-profit-card";
import { moneyLines, sumByCurrency } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { StatCard, StatValueLines } from "@/components/stat-card";
import { OrderStatusBadge } from "@/components/status-badges";
import { OPEN_STATUSES, toOrderBalance } from "@/lib/data";
import type { DB } from "@/lib/db/server";
import {
  formatDayLabel,
  formatLongDate,
  formatMoney,
  formatQty,
  formatRelative,
  formatSold,
  khDate,
  soldParts,
  khDateOf,
  khDayStartISO,
  type ProductUnit,
} from "@/lib/format";
import { ownerGrossProfit } from "@/lib/profit";

/**
 * The admin dashboard while stock is hidden (FEATURES.stock off, Phase 7b).
 * Confirming an order no longer moves stock, so everything here comes from
 * the orders themselves. Litres and units are shown side by side, never added.
 */
export async function SalesDashboard({ db, isOwner }: { db: DB; isOwner: boolean }) {
  const weekStart = khDayStartISO(6);

  const [weekRes, openRes, draftsRes, recentRes, itemsRes, profit, samplesRes] = await Promise.all([
    db.from("order_balances").select("*").in("status", ["confirmed", "delivered"]).gte("confirmed_at", weekStart),
    db.from("order_balances").select("*").in("payment_status", [...OPEN_STATUSES]),
    db.from("order_balances").select("order_id").eq("status", "draft").limit(1000),
    db.from("order_balances").select("*").order("created_at", { ascending: false }).limit(7),
    db
      .from("order_items")
      .select("qty, pack_size, product_id, product:products(name_en, unit), ord:orders!inner(confirmed_at, status)")
      .eq("is_sample", false)
      .gte("ord.confirmed_at", weekStart)
      .in("ord.status", ["confirmed", "delivered"]),
    isOwner ? ownerGrossProfit(db, weekStart) : Promise.resolve(null),
    db
      .from("order_items")
      .select("qty, pack_size, ord:orders!inner(confirmed_at, status, created_by)")
      .eq("is_sample", true)
      .gte("ord.confirmed_at", weekStart)
      .in("ord.status", ["confirmed", "delivered"]),
  ]);

  // Orders confirmed per Cambodian day (cancelled ones drop out by status).
  const week = (weekRes.data ?? []).map(toOrderBalance);
  const days: OrdersPoint[] = Array.from({ length: 7 }, (_, i) => {
    const date = khDate(6 - i);
    return { date, label: formatDayLabel(date), orders: 0, litres: 0, units: 0 };
  });
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (const o of week) {
    const d = o.confirmedAt ? byDate.get(khDateOf(o.confirmedAt)) : undefined;
    if (!d) continue;
    d.orders += 1;
    d.litres += o.litres;
    d.units += o.units;
  }
  const today = days[days.length - 1];
  const todayOrders = week.filter((o) => o.confirmedAt && khDateOf(o.confirmedAt) === today.date);
  const revenueToday = sumByCurrency(todayOrders, (o) => o.currency, (o) => o.total);
  const weekLitres = days.reduce((s, d) => s + d.litres, 0);
  const weekUnits = days.reduce((s, d) => s + d.units, 0);

  const open = (openRes.data ?? []).map(toOrderBalance);
  const outstanding = sumByCurrency(open, (o) => o.currency, (o) => o.balance);
  const overdueCount = open.filter((o) => o.paymentStatus === "overdue").length;
  const drafts = draftsRes.data?.length ?? 0;
  const recent = (recentRes.data ?? []).map(toOrderBalance);

  // Most-ordered products this week: in how many order lines, and how much (a box counts as its bottles).
  const top = new Map<string, { id: string; name: string; unit: ProductUnit; qty: number; lines: number }>();
  for (const item of itemsRes.data ?? []) {
    const row = top.get(item.product_id) ?? {
      id: item.product_id,
      name: item.product?.name_en ?? "—",
      unit: item.product?.unit ?? "unit",
      qty: 0,
      lines: 0,
    };
    row.qty += Number(item.qty) * item.pack_size;
    row.lines += 1;
    top.set(item.product_id, row);
  }
  const topProducts = [...top.values()].sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name)).slice(0, 6);

  // Free samples this week, in pieces, per salesperson (who created the order).
  const samplesBy = new Map<string, number>();
  for (const s of samplesRes.data ?? []) {
    const who = s.ord?.created_by ?? "";
    samplesBy.set(who, (samplesBy.get(who) ?? 0) + Number(s.qty) * s.pack_size);
  }
  const samplePieces = [...samplesBy.values()].reduce((a, b) => a + b, 0);
  const { data: givers } = samplesBy.size
    ? await db.from("profiles").select("id, full_name").in("id", [...samplesBy.keys()])
    : { data: [] as { id: string; full_name: string }[] };
  const giverName = new Map((givers ?? []).map((g) => [g.id, g.full_name]));

  return (
    <>
      <PageHeader title="Dashboard" subtitle={formatLongDate()} />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          tone="amber"
          label="Today's Revenue"
          value={<StatValueLines lines={moneyLines(revenueToday)} />}
          caption={`${todayOrders.length} ${todayOrders.length === 1 ? "order" : "orders"} confirmed today`}
        />
        <StatCard
          tone="blue"
          label="Sold Today"
          value={<StatValueLines lines={soldParts(today.litres, today.units)} />}
          caption={`${formatSold(weekLitres, weekUnits)} in the last 7 days`}
        />
        <StatCard
          tone={overdueCount ? "red" : "gray"}
          label="Unpaid Orders"
          value={open.length}
          caption={open.length ? `${moneyLines(outstanding).join(" + ")} · ${overdueCount} overdue` : "everything is paid"}
        />
        <StatCard
          tone={drafts ? "amber" : "gray"}
          label="Draft Orders"
          value={drafts}
          caption={drafts ? "saved but not confirmed yet" : "nothing waiting"}
        />
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-[1fr_380px]">
        <section className="rounded-2xl border bg-card p-6">
          <div className="mb-2">
            <h2 className="font-semibold">Orders · 7 Days</h2>
            <p className="text-sm text-muted-foreground">Orders confirmed per day</p>
          </div>
          <OrdersChart data={days} />
        </section>

        <section className="rounded-2xl border bg-card p-6">
          <h2 className="mb-4 font-semibold">Recent Orders</h2>
          {recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">No orders yet.</p>
          ) : (
            <ul className="divide-y">
              {recent.map((o) => (
                <li key={o.id} className="py-3 first:pt-0">
                  <Link href={`/admin/orders/${o.id}`} className="flex items-start justify-between gap-3 hover:opacity-80">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{o.customerName ?? "—"}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        <span className="font-mono">{o.code}</span> · {formatRelative(o.createdAt)}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="num text-sm font-semibold">{formatMoney(o.total, o.currency)}</span>
                      <OrderStatusBadge status={o.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/admin/orders" className="mt-2 inline-block text-sm text-muted-foreground underline-offset-2 hover:underline">
            All orders →
          </Link>
        </section>
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-[1fr_380px]">
        <section className="rounded-2xl border bg-card p-6">
          <h2 className="mb-4 font-semibold">Top Products · 7 Days</h2>
          {topProducts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing sold in the last 7 days.</p>
          ) : (
            <ul className="divide-y">
              {topProducts.map((p) => (
                <li key={p.id} className="flex items-baseline justify-between gap-3 py-2.5 text-sm first:pt-0">
                  <span className="min-w-0 truncate font-medium">{p.name}</span>
                  <span className="shrink-0 text-muted-foreground">
                    <span className="num font-medium text-foreground">{formatQty(p.qty, p.unit)}</span> · {p.lines}{" "}
                    {p.lines === 1 ? "order" : "orders"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="space-y-6">
          {profit ? <GrossProfitCard profit={profit} /> : null}
          <section className="rounded-2xl border bg-card p-6">
            <h2 className="mb-1 font-semibold">Free Samples · 7 Days</h2>
            <p className="mb-3 text-sm text-muted-foreground">
              {samplePieces ? `${formatQty(samplePieces, "unit")} given away` : "No samples given this week."}
            </p>
            {samplePieces ? (
              <ul className="space-y-1.5 text-sm">
                {[...samplesBy]
                  .sort((a, b) => b[1] - a[1])
                  .map(([who, pieces]) => (
                    <li key={who} className="flex justify-between gap-3">
                      <span className="truncate">{giverName.get(who) ?? "—"}</span>
                      <span className="num shrink-0 text-muted-foreground">{formatQty(pieces, "unit")}</span>
                    </li>
                  ))}
              </ul>
            ) : null}
            {profit && (profit.samplesCost.KHR || profit.samplesCost.USD) ? (
              <p className="mt-3 border-t pt-3 text-sm">
                <span className="text-muted-foreground">Cost to you: </span>
                <span className="num font-medium">{moneyLines(profit.samplesCost).join(" + ")}</span>
                <span className="ml-1 text-xs text-muted-foreground">(owner only)</span>
              </p>
            ) : null}
          </section>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { href: "/admin/orders", label: "Orders", Icon: ClipboardListIcon },
          { href: "/admin/payments", label: "Payments", Icon: BanknoteIcon },
          { href: "/admin/customers", label: "Customers", Icon: UsersIcon },
          { href: "/admin/products", label: "Products", Icon: BoxIcon },
        ].map(({ href, label, Icon }) => (
          <Link
            key={href}
            href={href}
            className="flex items-center gap-3 rounded-2xl border bg-card px-6 py-5 text-[17px] font-semibold transition-colors hover:bg-muted/50"
          >
            <Icon className="size-5 text-muted-foreground" />
            {label}
          </Link>
        ))}
      </div>
    </>
  );
}
