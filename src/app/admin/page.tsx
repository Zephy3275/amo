import { BoxIcon, Building2Icon, CylinderIcon, FlaskConicalIcon, ShuffleIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { type VolumePoint, VolumeChart } from "@/components/charts/volume-chart";
import { LevelBar } from "@/components/meters";
import { moneyLines, sumByCurrency } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { StatCard, StatValueLines } from "@/components/stat-card";
import { BatchStatusBadge, MovementTypeBadge, Pill } from "@/components/status-badges";
import { requireRole } from "@/lib/auth";
import { fetchProductStock, fetchTankLevels, OPEN_STATUSES, toOrderBalance } from "@/lib/data";
import { FEATURES } from "@/lib/features";
import {
  type Currency,
  formatDayLabel,
  formatLitres,
  formatLongDate,
  formatMoney,
  formatNumber,
  formatPercent,
  formatQty,
  formatRelative,
  khDate,
  khDateOf,
  khDayStartISO,
  priceIn,
} from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { movementRoute, stockByProduct } from "@/lib/stock";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const user = await requireRole("owner", "manager");
  const isOwner = user.profile.role === "owner";
  const db = await createClient();
  const today = khDayStartISO(0);
  const weekStart = khDayStartISO(6);

  const [todayOrdersRes, openOrdersRes, movesRes, recentRes, batchesRes, tanks, stock, productsRes] = await Promise.all([
    db.from("order_balances").select("*").in("status", ["confirmed", "delivered"]).gte("confirmed_at", today),
    db.from("order_balances").select("*").in("payment_status", [...OPEN_STATUSES]),
    db.from("stock_movements").select("type, qty, created_at, order_id, from_tank_id, to_tank_id").gte("created_at", weekStart),
    db
      .from("stock_movements")
      .select(
        "id, type, qty, created_at, reason, product:products(name_en, unit), facility:facilities(code), from_tank:tanks!stock_movements_from_tank_id_fkey(code, facility:facilities(code)), to_tank:tanks!stock_movements_to_tank_id_fkey(code, facility:facilities(code))",
      )
      .order("created_at", { ascending: false })
      .limit(7),
    db
      .from("production_batches")
      .select("id, code, status, target_qty, scheduled_for, product:products(name_en), facility:facilities(code)")
      .in("status", ["in_progress", "scheduled"])
      .order("scheduled_for", { ascending: true }),
    fetchTankLevels(db),
    fetchProductStock(db),
    db.from("products").select("id, name_en, unit, low_stock_at").eq("active", true),
  ]);

  const todayOrders = (todayOrdersRes.data ?? []).map(toOrderBalance);
  const openOrders = (openOrdersRes.data ?? []).map(toOrderBalance);
  const moves = movesRes.data ?? [];

  // Litres sold = bulk OUT movements from orders, minus reversals of cancelled orders.
  const soldDelta = (m: (typeof moves)[number]) =>
    m.order_id && m.type === "OUT" && m.from_tank_id ? Number(m.qty) : m.order_id && m.type === "IN" && m.to_tank_id ? -Number(m.qty) : 0;
  const days: VolumePoint[] = Array.from({ length: 7 }, (_, i) => {
    const date = khDate(6 - i);
    return { date, label: formatDayLabel(date), sold: 0, received: 0 };
  });
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (const m of moves) {
    const d = byDate.get(khDateOf(m.created_at));
    if (!d) continue;
    d.sold += soldDelta(m);
    if (m.type === "IN" && m.to_tank_id && !m.order_id) d.received += Number(m.qty);
  }
  const litresToday = days[days.length - 1]?.sold ?? 0;

  const revenueToday = sumByCurrency(todayOrders, (o) => o.currency, (o) => o.total);
  const outstanding = sumByCurrency(openOrders, (o) => o.currency, (o) => o.balance);
  const overdueCount = openOrders.filter((o) => o.paymentStatus === "overdue").length;

  // While tanks are hidden, levels are per product and facility (one tank each, normally).
  const levels = stockByProduct(tanks);
  const lowLevels = FEATURES.tanks ? tanks.filter((t) => t.active && t.low) : levels.filter((l) => l.low);
  const lowProducts = (productsRes.data ?? []).filter((p) => (stock.total.get(p.id) ?? 0) <= Number(p.low_stock_at));
  const batches = FEATURES.production ? (batchesRes.data ?? []) : [];
  const activeTanks = tanks.filter((t) => t.active);
  const totalVolume = activeTanks.reduce((s, t) => s + t.volume, 0);
  const totalCapacity = activeTanks.reduce((s, t) => s + t.capacity, 0);

  const profit = isOwner ? await ownerGrossProfit(db, weekStart) : null;
  const sideColumn = FEATURES.production || profit !== null;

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
        <StatCard tone="blue" label="Litres Sold Today" value={formatLitres(litresToday)} caption={`${formatLitres(days.reduce((s, d) => s + d.sold, 0))} in the last 7 days`} />
        <StatCard
          tone={overdueCount ? "red" : "gray"}
          label="Unpaid Orders"
          value={openOrders.length}
          caption={openOrders.length ? `${moneyLines(outstanding).join(" + ")} · ${overdueCount} overdue` : "everything is paid"}
        />
        <StatCard
          tone={lowLevels.length + lowProducts.length ? "red" : "green"}
          label="Low Stock Alerts"
          value={lowLevels.length + lowProducts.length}
          caption={`${plural(lowLevels.length, FEATURES.tanks ? "tank" : "stock level")} · ${plural(lowProducts.length, "product")} at or below their threshold`}
        />
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-[1fr_380px]">
        <section className="rounded-2xl border bg-card p-6">
          <div className="mb-2">
            <h2 className="font-semibold">Volume · 7 Days</h2>
            <p className="text-sm text-muted-foreground">
              Litres sold (orders) and received ({FEATURES.production ? "deliveries and production" : "deliveries"}), by day
            </p>
          </div>
          <VolumeChart data={days} />
        </section>

        <section className="rounded-2xl border bg-card p-6">
          <h2 className="mb-4 font-semibold">Recent Activity</h2>
          <ul className="divide-y">
            {(recentRes.data ?? []).map((m) => (
              <li key={m.id} className="flex items-start gap-3 py-3 first:pt-0">
                <MovementTypeBadge type={m.type} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {m.product?.name_en} · {formatQty(Number(m.qty), m.product?.unit)}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {movementRoute(m, FEATURES.tanks)} · {formatRelative(m.created_at)}
                  </p>
                </div>
              </li>
            ))}
            {batches.slice(0, 2).map((b) => (
              <li key={b.id} className="flex items-start gap-3 py-3">
                <Pill tone="gray" dot={false} className="rounded-md px-2 text-[11px] tracking-wide">
                  PRODUCTION
                </Pill>
                <p className="text-sm">
                  Batch <span className="font-mono">{b.code}</span> — {b.status === "in_progress" ? "in progress" : "scheduled"}
                </p>
              </li>
            ))}
          </ul>
          <Link href="/admin/movements" className="mt-2 inline-block text-sm text-muted-foreground underline-offset-2 hover:underline">
            All movements →
          </Link>
        </section>
      </div>

      <div className={`mb-6 grid gap-6 ${sideColumn ? "xl:grid-cols-[1fr_380px]" : ""}`}>
        <section className="rounded-2xl border bg-card p-6">
          <div className="mb-4 flex items-baseline justify-between gap-3">
            <h2 className="font-semibold">{FEATURES.tanks ? "Tank Levels" : "Stock Levels"}</h2>
            <span className="text-sm text-muted-foreground">
              {formatLitres(totalVolume)} of {formatLitres(totalCapacity)} · {formatPercent(totalCapacity ? totalVolume / totalCapacity : 0)}
            </span>
          </div>
          <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
            {FEATURES.tanks ? null : levels.map((l) => (
              <div key={l.key}>
                <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
                  <span className="min-w-0">
                    <span className="font-mono text-[13px] text-muted-foreground">{l.facilityCode}</span> {l.productName ?? "General"}
                  </span>
                  <span className="num shrink-0 font-medium">
                    {formatNumber(l.volume)} <span className="text-muted-foreground">/ {formatNumber(l.capacity)} L</span>
                  </span>
                </div>
                <LevelBar fraction={l.utilization} low={l.low} />
                {l.low ? <p className="mt-1 text-[11px] font-semibold text-amber-700">LOW</p> : null}
              </div>
            ))}
            {FEATURES.tanks && activeTanks.map((t) => (
              <div key={t.id}>
                <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate">
                    <span className="font-mono text-[13px] text-muted-foreground">{t.code}</span> {t.productName ?? "General"}
                  </span>
                  <span className="num shrink-0 font-medium">
                    {formatNumber(t.volume)} <span className="text-muted-foreground">/ {formatNumber(t.capacity)} L</span>
                  </span>
                </div>
                <LevelBar fraction={t.utilization} low={t.low} />
                {t.low ? <p className="mt-1 text-[11px] font-semibold text-amber-700">LOW · at or below {formatLitres(t.lowLevel)}</p> : null}
              </div>
            ))}
          </div>
        </section>

        {sideColumn ? (
        <div className="space-y-6">
          {FEATURES.production ? (
          <section className="rounded-2xl border bg-card p-6">
            <h2 className="mb-3 font-semibold">Production</h2>
            {batches.length === 0 ? (
              <p className="text-sm text-muted-foreground">No batches in progress or scheduled.</p>
            ) : (
              <ul className="space-y-3">
                {batches.slice(0, 4).map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0">
                      <span className="font-mono font-medium">{b.code}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {b.product?.name_en} · {b.facility?.code} · {formatLitres(Number(b.target_qty))}
                      </span>
                    </span>
                    <BatchStatusBadge status={b.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
          ) : null}

          {profit ? (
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
          ) : null}
        </div>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { href: "/admin/products", label: "Products", Icon: BoxIcon },
          { href: "/admin/facilities", label: "Facilities", Icon: Building2Icon },
          FEATURES.tanks
            ? { href: "/admin/tanks", label: "Tanks", Icon: CylinderIcon }
            : { href: "/admin/movements", label: "Movements", Icon: ShuffleIcon },
          FEATURES.production
            ? { href: "/admin/production", label: "Production", Icon: FlaskConicalIcon }
            : { href: "/admin/customers", label: "Customers", Icon: UsersIcon },
        ].map(({ href, label, Icon }) => (
          <Link key={href} href={href} className="flex items-center gap-3 rounded-2xl border bg-card px-6 py-5 text-[17px] font-semibold transition-colors hover:bg-muted/50">
            <Icon className="size-5 text-muted-foreground" />
            {label}
          </Link>
        ))}
      </div>
    </>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Owner only: revenue minus cost for confirmed lines in the period (same currency only). */
async function ownerGrossProfit(db: Awaited<ReturnType<typeof createClient>>, since: string) {
  const [itemsRes, costsRes] = await Promise.all([
    db
      .from("order_items")
      .select("qty, line_total, product_id, ord:orders!inner(currency, confirmed_at, status, khr_per_usd)")
      .gte("ord.confirmed_at", since)
      .in("ord.status", ["confirmed", "delivered"]),
    db.from("product_costs").select("product_id, cost_price, currency, effective_from").order("effective_from", { ascending: false }),
  ]);
  const costs = costsRes.data ?? [];
  const result: Record<Currency, { revenue: number; cost: number }> & { missingCosts: number } = {
    KHR: { revenue: 0, cost: 0 },
    USD: { revenue: 0, cost: 0 },
    missingCosts: 0,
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
    result[order.currency].revenue += Number(item.line_total ?? 0);
    result[order.currency].cost += Number(item.qty) * unitCost;
  }
  return result;
}
