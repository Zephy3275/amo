import Link from "next/link";
import { CustomerName } from "@/components/customer-name";
import { PaymentDialog } from "@/components/forms/payment-form";
import { MoneyByCurrency, moneyLines, sumByCurrency } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { StatCard, StatValueLines } from "@/components/stat-card";
import { PaymentStatusBadge } from "@/components/status-badges";
import { EmptyState, TableCard, TD, TH } from "@/components/table-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { fetchSecondPhones, OPEN_STATUSES, type OrderBalance, toOrderBalance } from "@/lib/data";
import { formatDate, formatMoney } from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Receivables" };

// Simple "who owes what" from order_balances. Credit limits, aging buckets
// and statements are Phase 4 (only if partial payment becomes common).
export default async function ReceivablesPage() {
  await requireRole("owner", "manager");
  const db = await createClient();
  const [{ data, error }, secondPhone] = await Promise.all([
    db.from("order_balances").select("*").in("payment_status", [...OPEN_STATUSES]).order("due_date", { ascending: true }),
    fetchSecondPhones(db),
  ]);
  if (error) throw new Error(error.message);
  const open = (data ?? []).map(toOrderBalance);

  const byCustomer = new Map<string, { name: string; phone: string | null; orders: OrderBalance[] }>();
  for (const o of open) {
    const c = byCustomer.get(o.customerId) ?? { name: o.customerName ?? "—", phone: o.customerPhone, orders: [] };
    c.orders.push(o);
    byCustomer.set(o.customerId, c);
  }
  const customers = [...byCustomer.entries()]
    .map(([id, c]) => ({
      id,
      ...c,
      owed: sumByCurrency(c.orders, (o) => o.currency, (o) => o.balance),
      maxOverdue: Math.max(0, ...c.orders.map((o) => o.daysOverdue)),
      oldestDue: c.orders.map((o) => o.dueDate).filter(Boolean).sort()[0] ?? null,
    }))
    .sort((a, b) => b.maxOverdue - a.maxOverdue || b.orders.length - a.orders.length);

  const totalOwed = sumByCurrency(open, (o) => o.currency, (o) => o.balance);
  const overdueOwed = sumByCurrency(
    open.filter((o) => o.paymentStatus === "overdue"),
    (o) => o.currency,
    (o) => o.balance,
  );

  return (
    <>
      <PageHeader title="Receivables" subtitle="Unpaid and partly paid orders, grouped by customer. Riel and dollars are never added together." />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard tone="amber" label="Outstanding" value={<StatValueLines lines={moneyLines(totalOwed)} />} caption={`${open.length} open orders`} />
        <StatCard tone="red" label="Overdue amount" value={<StatValueLines lines={moneyLines(overdueOwed)} />} caption="past the due date" />
        <StatCard label="Customers owing" value={customers.length} caption="with an open balance" />
        <StatCard
          tone="red"
          label="Oldest overdue"
          value={customers[0]?.maxOverdue ? `${customers[0].maxOverdue}d` : "—"}
          caption={customers[0]?.maxOverdue ? customers[0].name : "nothing overdue"}
        />
      </div>

      <TableCard className="mb-6">
        <div className="border-b px-5 py-4 font-semibold">By customer</div>
        {customers.length === 0 ? (
          <EmptyState title="Nobody owes anything" hint="All confirmed orders are paid in full." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Customer</TableHead>
                <TableHead className={cn(TH, "text-right")}>Open orders</TableHead>
                <TableHead className={cn(TH, "text-right")}>Owed</TableHead>
                <TableHead className={cn(TH, "text-center")}>Oldest due</TableHead>
                <TableHead className={cn(TH, "text-right")}>Days overdue</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className={TD}>
                    <CustomerName name={c.name} phone={c.phone} phone2={secondPhone.get(c.id)} />
                  </TableCell>
                  <TableCell className={cn(TD, "num text-right")}>{c.orders.length}</TableCell>
                  <TableCell className={cn(TD, "text-right font-semibold")}>
                    <MoneyByCurrency totals={c.owed} className="items-end" />
                  </TableCell>
                  <TableCell className={cn(TD, "text-center")}>{formatDate(c.oldestDue)}</TableCell>
                  <TableCell className={cn(TD, "num text-right", c.maxOverdue > 0 && "font-semibold text-red-600")}>
                    {c.maxOverdue > 0 ? c.maxOverdue : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>

      {open.length ? (
        <TableCard>
          <div className="border-b px-5 py-4 font-semibold">Open orders</div>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Order</TableHead>
                <TableHead className={TH}>Customer</TableHead>
                <TableHead className={cn(TH, "text-right")}>Total</TableHead>
                <TableHead className={cn(TH, "text-right")}>Balance</TableHead>
                <TableHead className={cn(TH, "text-center")}>Due</TableHead>
                <TableHead className={TH}>Status</TableHead>
                <TableHead className={cn(TH, "text-right")} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {open.map((o) => (
                <TableRow key={o.id}>
                  <TableCell className={TD}>
                    <Link href={`/admin/orders/${o.id}`} className="font-mono text-[13px] font-semibold hover:underline">
                      {o.code}
                    </Link>
                  </TableCell>
                  <TableCell className={TD}>
                    <CustomerName name={o.customerName} phone={o.customerPhone} phone2={secondPhone.get(o.customerId)} />
                  </TableCell>
                  <TableCell className={cn(TD, "num text-right")}>{formatMoney(o.total, o.currency)}</TableCell>
                  <TableCell className={cn(TD, "num text-right font-semibold")}>{formatMoney(o.balance, o.currency)}</TableCell>
                  <TableCell className={cn(TD, "text-center")}>{formatDate(o.dueDate)}</TableCell>
                  <TableCell className={TD}>
                    <PaymentStatusBadge status={o.paymentStatus} daysOverdue={o.daysOverdue} />
                  </TableCell>
                  <TableCell className={cn(TD, "text-right")}>
                    <PaymentDialog canBackdate order={{ id: o.id, code: o.code, customerName: o.customerName ?? "", currency: o.currency, balance: o.balance }} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      ) : null}
    </>
  );
}
