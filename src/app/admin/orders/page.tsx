import { DownloadIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { FilterSelect, SearchInput } from "@/components/list-controls";
import { PageHeader } from "@/components/page-header";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/status-badges";
import { EmptyState, FilterBar, TableCard, TD, TH } from "@/components/table-card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { customersByPhone, param, searchTerm, toOrderBalance } from "@/lib/data";
import { FEATURES } from "@/lib/features";
import { type DB, createClient } from "@/lib/db/server";
import { formatDate, formatMoney, formatNumber, formatSold } from "@/lib/format";
import { isNameless } from "@/lib/phone";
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
  if (q) {
    // The search also finds orders by what they contain ("10W-40", "5L", a SKU).
    const [{ data: matching }, callers] = await Promise.all([
      db.from("products").select("id").or(`name_en.ilike.*${q}*,name_km.ilike.*${q}*,sku.ilike.*${q}*`).limit(50),
      customersByPhone(db, q), // ... and a customer's orders by their phone number, however it is written
    ]);
    const productIds = (matching ?? []).map((p) => p.id);
    const { data: withProduct } = productIds.length
      ? await db.from("order_items").select("order_id").in("product_id", productIds).limit(150)
      : { data: [] as { order_id: string }[] };
    const ids = [...new Set((withProduct ?? []).map((r) => r.order_id))];
    const customerIds = [...(callers ?? [])].slice(0, 100);
    query = query.or(
      [
        `code.ilike.*${q}*`,
        `customer_name.ilike.*${q}*`,
        ...(ids.length ? [`order_id.in.(${ids.join(",")})`] : []),
        ...(customerIds.length ? [`customer_id.in.(${customerIds.join(",")})`] : []),
      ].join(","),
    );
  }

  const [ordersRes, facilitiesRes] = await Promise.all([query, db.from("facilities").select("code, name").order("code")]);
  if (ordersRes.error) throw new Error(ordersRes.error.message);
  const orders = (ordersRes.data ?? []).map(toOrderBalance);
  const [items, secondPhone] = await Promise.all([orderItemsSummary(db, orders.map((o) => o.id)), secondPhones(db, orders.map((o) => o.customerId))]);
  /** The customer's numbers under the name. Without a name the first number stands in for it, so it isn't shown twice. */
  const phonesOf = (o: (typeof orders)[number]) =>
    [isNameless({ name: o.customerName, phone: o.customerPhone }) ? null : o.customerPhone, secondPhone.get(o.customerId)].filter((p): p is string => Boolean(p));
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
        <SearchInput placeholder="Search by order code, customer, phone or product…" className="flex-1" />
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
                <TableHead className={TH}>Items</TableHead>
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
                  <TableCell className={TD}>
                    <p className="font-medium">{o.customerName}</p>
                    {phonesOf(o).map((phone) => (
                      <p key={phone} className="font-mono text-xs text-muted-foreground">
                        {phone}
                      </p>
                    ))}
                  </TableCell>
                  {FEATURES.stock ? <TableCell className={cn(TD, "text-muted-foreground")}>{o.facilityCode}</TableCell> : null}
                  <TableCell className={cn(TD, "max-w-72 text-[13px]")}>
                    {(items.get(o.id) ?? []).slice(0, 2).map((line, i) => (
                      <p key={i} className="truncate" title={line}>
                        {line}
                      </p>
                    ))}
                    {(items.get(o.id)?.length ?? 0) > 2 ? (
                      <p className="text-xs text-muted-foreground">+{(items.get(o.id)?.length ?? 0) - 2} more</p>
                    ) : null}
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

/** Ids in groups of 100: more don't fit into the address of one request. */
const groupsOf100 = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, (i + 1) * 100));

/** The second phone number of the customers who have one (order_balances brings only the first). */
async function secondPhones(db: DB, customerIds: string[]): Promise<Map<string, string>> {
  const results = await Promise.all(
    groupsOf100([...new Set(customerIds)]).map((ids) => db.from("customers").select("id, phone2").in("id", ids).not("phone2", "is", null)),
  );
  return new Map(results.flatMap((r) => r.data ?? []).flatMap((c) => (c.phone2 ? [[c.id, c.phone2] as const] : [])));
}

/** What each order contained, one short line per order line ("3 × AMO 10W-40 1L (box of 24)"); samples last. */
async function orderItemsSummary(db: DB, orderIds: string[]): Promise<Map<string, string[]>> {
  const results = await Promise.all(
    groupsOf100(orderIds).map((ids) => db.from("order_items").select("order_id, qty, pack_size, is_sample, product:products(name_en, unit)").in("order_id", ids)),
  );
  const byOrder = new Map<string, { text: string; sample: boolean }[]>();
  for (const r of results)
    for (const i of r.data ?? []) {
      const name = i.product?.name_en ?? "—";
      const qty = Number(i.qty);
      const text = i.is_sample
        ? `${formatNumber(qty * i.pack_size)} × ${name} (free sample)`
        : i.pack_size > 1
          ? `${formatNumber(qty)} × ${name} (box of ${i.pack_size})`
          : i.product?.unit === "L"
            ? `${formatNumber(qty)} L ${name}`
            : `${formatNumber(qty)} × ${name}`;
      const list = byOrder.get(i.order_id) ?? [];
      list.push({ text, sample: i.is_sample });
      byOrder.set(i.order_id, list);
    }
  return new Map([...byOrder].map(([id, list]) => [id, list.sort((a, b) => Number(a.sample) - Number(b.sample)).map((l) => l.text)]));
}
