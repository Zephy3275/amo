import { DownloadIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { FilterSelect, SearchInput } from "@/components/list-controls";
import { PageHeader } from "@/components/page-header";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/status-badges";
import { EmptyState, FilterBar, TableCard, TD, TH } from "@/components/table-card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { param, searchTerm, toOrderBalance } from "@/lib/data";
import { FEATURES } from "@/lib/features";
import { formatDate, formatMoney, formatQty, formatSold } from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Orders" };

const STATUSES = ["draft", "confirmed", "delivered", "cancelled"] as const;

export default async function OrdersPage(props: PageProps<"/admin/orders">) {
  await requireRole("owner", "manager");
  const sp = await props.searchParams;
  const q = searchTerm(sp.q);
  const status = param(sp.status);
  const facility = FEATURES.stock ? param(sp.facility) : "";

  const db = await createClient();
  let query = db.from("order_balances").select("*").order("created_at", { ascending: false }).limit(300);
  if ((STATUSES as readonly string[]).includes(status)) query = query.eq("status", status as (typeof STATUSES)[number]);
  if (facility) query = query.eq("facility_code", facility);
  if (q) query = query.or(`code.ilike.*${q}*,customer_name.ilike.*${q}*`);

  const [ordersRes, facilitiesRes] = await Promise.all([query, db.from("facilities").select("code, name").order("code")]);
  if (ordersRes.error) throw new Error(ordersRes.error.message);
  const orders = (ordersRes.data ?? []).map(toOrderBalance);
  const sold = orders.filter((o) => o.status !== "cancelled" && o.status !== "draft");
  const litres = sold.reduce((s, o) => s + o.litres, 0);
  const units = sold.reduce((s, o) => s + o.units, 0);

  return (
    <>
      <PageHeader
        title="Orders"
        subtitle={`${orders.length} orders shown · ${formatSold(litres, units)} sold`}
        actions={
          <>
            <Button variant="outline" size="lg" asChild>
              <Link href="/api/export/orders" prefetch={false}>
                <DownloadIcon /> Export CSV
              </Link>
            </Button>
            <Button size="lg" asChild>
              <Link href="/admin/orders/new">
                <PlusIcon /> New Order
              </Link>
            </Button>
          </>
        }
      />
      <FilterBar>
        <SearchInput placeholder="Search by order code or customer…" className="flex-1" />
        <FilterSelect param="status" allLabel="All statuses" options={STATUSES.map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))} />
        {FEATURES.stock ? (
          <FilterSelect param="facility" allLabel="All facilities" options={(facilitiesRes.data ?? []).map((f) => ({ value: f.code, label: f.code }))} />
        ) : null}
      </FilterBar>
      <TableCard>
        {orders.length === 0 ? (
          <EmptyState title="No orders match" hint="Create one with “New Order”." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Order</TableHead>
                <TableHead className={TH}>Customer</TableHead>
                {FEATURES.stock ? <TableHead className={TH}>Facility</TableHead> : null}
                <TableHead className={cn(TH, "text-right")}>Quantity</TableHead>
                <TableHead className={cn(TH, "text-right")}>Total</TableHead>
                <TableHead className={cn(TH, "text-right")}>Balance</TableHead>
                <TableHead className={TH}>Payment</TableHead>
                <TableHead className={TH}>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((o) => (
                <TableRow key={o.id} className="cursor-pointer">
                  <TableCell className={TD}>
                    <Link href={`/admin/orders/${o.id}`} className="font-mono text-[13px] font-semibold hover:underline">
                      {o.code}
                    </Link>
                    <p className="text-xs text-muted-foreground">{formatDate(o.createdAt)}</p>
                  </TableCell>
                  <TableCell className={cn(TD, "font-medium")}>{o.customerName}</TableCell>
                  {FEATURES.stock ? <TableCell className={cn(TD, "text-muted-foreground")}>{o.facilityCode}</TableCell> : null}
                  <TableCell className={cn(TD, "num text-right")}>
                    {o.litres ? formatQty(o.litres, "L") : null}
                    {o.litres && o.units ? <br /> : null}
                    {o.units ? formatQty(o.units, "unit") : null}
                  </TableCell>
                  <TableCell className={cn(TD, "num text-right font-medium")}>{formatMoney(o.total, o.currency)}</TableCell>
                  <TableCell className={cn(TD, "num text-right", o.paymentStatus === "overdue" && "font-semibold text-red-600")}>
                    {o.paymentStatus && o.balance > 0 ? formatMoney(o.balance, o.currency) : "—"}
                  </TableCell>
                  <TableCell className={TD}>
                    <PaymentStatusBadge status={o.paymentStatus} daysOverdue={o.daysOverdue} />
                  </TableCell>
                  <TableCell className={TD}>
                    <OrderStatusBadge status={o.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
    </>
  );
}
