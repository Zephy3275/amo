import { DownloadIcon } from "lucide-react";
import Link from "next/link";
import { type CollectionPoint, CollectionChart } from "@/components/charts/collection-chart";
import { FilterChips } from "@/components/filter-chips";
import { PaymentDialog } from "@/components/forms/payment-form";
import { SearchInput } from "@/components/list-controls";
import { moneyLines, sumByCurrency } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { StatCard, StatValueLines } from "@/components/stat-card";
import { PaymentStatusBadge } from "@/components/status-badges";
import { EmptyState, TableCard, TD, TH } from "@/components/table-card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { customersByPhone, OPEN_STATUSES, param, toOrderBalance } from "@/lib/data";
import { formatDate, formatDayLabel, formatMoney, khDate, khDateOf, khDayStartISO } from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { isNameless } from "@/lib/phone";
import { cn } from "@/lib/utils";

export const metadata = { title: "Payments" };

export default async function PaymentsPage(props: PageProps<"/admin/payments">) {
  await requireRole("owner", "manager");
  const sp = await props.searchParams;
  const status = param(sp.status);
  const q = param(sp.q).toLowerCase();

  const db = await createClient();
  const [ordersRes, paymentsRes, callers] = await Promise.all([
    db.from("order_balances").select("*").in("status", ["confirmed", "delivered"]).order("created_at", { ascending: false }),
    db.from("payments").select("order_id, amount, currency, paid_at").is("voided_at", null),
    customersByPhone(db, q),
  ]);
  if (ordersRes.error) throw new Error(ordersRes.error.message);
  const orders = (ordersRes.data ?? []).map(toOrderBalance);
  const payments = paymentsRes.data ?? [];

  // KPIs: KHR and USD are always reported separately.
  const open = orders.filter((o) => o.paymentStatus && (OPEN_STATUSES as readonly string[]).includes(o.paymentStatus));
  const overdue = orders.filter((o) => o.paymentStatus === "overdue");
  const todayStart = khDayStartISO(0);
  const todays = payments.filter((p) => p.paid_at >= todayStart);
  const collected = sumByCurrency(payments, (p) => p.currency, (p) => Number(p.amount));
  const outstanding = sumByCurrency(open, (o) => o.currency, (o) => o.balance);
  const todayPaid = sumByCurrency(todays, (p) => p.currency, (p) => Number(p.amount));
  const settledToday = orders.filter((o) => o.paymentStatus === "paid" && o.lastPaidAt && o.lastPaidAt >= todayStart).length;

  // Collection trend: last 14 days by payment date (Cambodian calendar days).
  const days: CollectionPoint[] = Array.from({ length: 14 }, (_, i) => {
    const date = khDate(13 - i);
    return { date, label: formatDayLabel(date), KHR: 0, USD: 0 };
  });
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (const p of payments) {
    const d = byDate.get(khDateOf(p.paid_at));
    if (d) d[p.currency] += Number(p.amount);
  }

  const count = (s: string) => orders.filter((o) => o.paymentStatus === s).length;
  const chips = [
    { value: "", label: "All Orders", count: orders.length, tone: "gray" as const },
    { value: "unpaid", label: "Not Yet Paid", count: count("unpaid"), tone: "amber" as const },
    { value: "partial", label: "Partly Paid", count: count("partial"), tone: "blue" as const },
    { value: "paid", label: "Fully Paid", count: count("paid"), tone: "green" as const },
    { value: "overdue", label: "Overdue", count: count("overdue"), tone: "red" as const },
  ];
  const shown = orders.filter(
    (o) => (!status || o.paymentStatus === status) && (!q || [o.code, o.customerName ?? ""].some((s) => s.toLowerCase().includes(q)) || callers?.has(o.customerId)),
  );
  const hrefFor = (value: string) => {
    const p = new URLSearchParams();
    if (value) p.set("status", value);
    if (q) p.set("q", q);
    const s = p.toString();
    return s ? `/admin/payments?${s}` : "/admin/payments";
  };

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle={`${orders.length} orders · ${moneyLines(outstanding).join(" + ")} outstanding`}
        actions={
          <Button variant="outline" size="lg" asChild>
            <Link href="/api/export/payments" prefetch={false}>
              <DownloadIcon /> Export CSV
            </Link>
          </Button>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard tone="green" label="Total Collected" value={<StatValueLines lines={moneyLines(collected)} />} caption={`all-time · ${payments.length} payments`} />
        <StatCard tone="amber" label="Outstanding" value={<StatValueLines lines={moneyLines(outstanding)} />} caption={`${open.length} unpaid orders`} />
        <StatCard
          tone="red"
          label="Overdue"
          value={overdue.length}
          caption={`${overdue.reduce((s, o) => s + o.daysOverdue, 0)} total overdue days`}
        />
        <StatCard tone="blue" label="Today's Paid" value={<StatValueLines lines={moneyLines(todayPaid)} />} caption={`${settledToday} fully settled today`} />
      </div>

      <section className="mb-7 rounded-2xl border bg-card p-6">
        <div className="mb-1">
          <h2 className="font-semibold">Collection Trend</h2>
          <p className="text-sm text-muted-foreground">Last 14 days by payment date</p>
        </div>
        <CollectionChart data={days} />
      </section>

      <FilterChips chips={chips} active={status} hrefFor={hrefFor} />
      <SearchInput placeholder="Search by customer, phone or order ID…" className="mb-5 max-w-xl" />

      <TableCard>
        {shown.length === 0 ? (
          <EmptyState title="No orders in this view" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Order</TableHead>
                <TableHead className={TH}>Customer</TableHead>
                <TableHead className={cn(TH, "text-right")}>Total</TableHead>
                <TableHead className={cn(TH, "text-right")}>Paid</TableHead>
                <TableHead className={cn(TH, "text-right")}>Balance</TableHead>
                <TableHead className={cn(TH, "text-center")}>Payment date</TableHead>
                <TableHead className={cn(TH, "text-center")}>Due date</TableHead>
                <TableHead className={cn(TH, "text-center")}>Status</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((o) => {
                const pct = o.total > 0 ? Math.round((o.paid / o.total) * 100) : 0;
                const isOverdue = o.paymentStatus === "overdue";
                return (
                  <TableRow key={o.id} className={cn(isOverdue && "bg-red-50/60 shadow-[inset_3px_0_0_0_#dc2626] hover:bg-red-50")}>
                    <TableCell className={TD}>
                      <Link href={`/admin/orders/${o.id}`} className="font-mono text-[13px] font-semibold hover:underline">
                        {o.code}
                      </Link>
                      <p className="text-xs text-muted-foreground">{formatDate(o.createdAt)}</p>
                    </TableCell>
                    <TableCell className={TD}>
                      <p className="font-medium">{o.customerName}</p>
                      <p className="font-mono text-xs text-muted-foreground">{isNameless({ name: o.customerName, phone: o.customerPhone }) ? "" : o.customerPhone}</p>
                    </TableCell>
                    <TableCell className={cn(TD, "num text-right font-mono")}>{formatMoney(o.total, o.currency)}</TableCell>
                    <TableCell className={cn(TD, "text-right")}>
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-1.5 w-10 overflow-hidden rounded-full bg-meter-track" aria-hidden>
                          <div className="h-full rounded-full bg-meter" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="num text-xs font-medium">{pct}%</span>
                      </div>
                      <p className="num text-xs text-muted-foreground">{formatMoney(o.paid, o.currency)}</p>
                    </TableCell>
                    <TableCell className={cn(TD, "num text-right font-mono", isOverdue && "font-semibold text-red-600")}>
                      {o.balance > 0 ? formatMoney(o.balance, o.currency) : <span className="text-emerald-600">—</span>}
                    </TableCell>
                    <TableCell className={cn(TD, "text-center text-muted-foreground")}>{o.lastPaidAt ? formatDate(o.lastPaidAt) : "—"}</TableCell>
                    <TableCell className={cn(TD, "text-center")}>{o.balance > 0 ? formatDate(o.dueDate) : "—"}</TableCell>
                    <TableCell className={cn(TD, "text-center")}>
                      <PaymentStatusBadge status={o.paymentStatus} daysOverdue={o.daysOverdue} />
                    </TableCell>
                    <TableCell className={cn(TD, "text-right")}>
                      {o.balance > 0 ? (
                        <PaymentDialog
                          canBackdate
                          order={{ id: o.id, code: o.code, customerName: o.customerName ?? "", currency: o.currency, balance: o.balance }}
                        />
                      ) : (
                        <Button variant="ghost" size="sm" asChild>
                          <Link href={`/admin/orders/${o.id}`}>View</Link>
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableCard>
    </>
  );
}
