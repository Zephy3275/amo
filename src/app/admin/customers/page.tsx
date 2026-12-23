import { CustomerDialog } from "@/components/forms/catalog-dialogs";
import { FilterSelect, SearchInput } from "@/components/list-controls";
import { MoneyByCurrency, sumByCurrency } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { ActiveBadge, Pill } from "@/components/status-badges";
import { EmptyState, FilterBar, TableCard, TD, TH } from "@/components/table-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { OPEN_STATUSES, param, toOrderBalance } from "@/lib/data";
import { CUSTOMER_TYPE_LABELS } from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { loadSalespeople } from "@/lib/options";
import { cn } from "@/lib/utils";

export const metadata = { title: "Customers" };

export default async function CustomersPage(props: PageProps<"/admin/customers">) {
  await requireRole("owner", "manager");
  const sp = await props.searchParams;
  const q = param(sp.q).toLowerCase();
  const type = param(sp.type);
  const person = param(sp.salesperson);

  const db = await createClient();
  const [customersRes, ordersRes, salespeople] = await Promise.all([
    db.from("customers").select("*").order("name"),
    db.from("order_balances").select("*").in("status", ["confirmed", "delivered"]),
    loadSalespeople(db),
  ]);
  const nameOf = new Map(salespeople.map((s) => [s.id, s.name]));
  if (customersRes.error) throw new Error(customersRes.error.message);
  const orders = (ordersRes.data ?? []).map(toOrderBalance);

  const customers = (customersRes.data ?? []).filter(
    (c) =>
      (!type || c.type === type) &&
      (!person || (person === "none" ? !c.salesperson_id : c.salesperson_id === person)) &&
      (!q || [c.name, c.phone ?? "", c.notes ?? "", c.area ?? ""].some((s) => s.toLowerCase().includes(q))),
  );

  return (
    <>
      <PageHeader title="Customers" subtitle={`${customersRes.data?.length ?? 0} customers`} actions={<CustomerDialog salespeople={salespeople} existing={customersRes.data ?? []} />} />
      <FilterBar>
        <SearchInput placeholder="Search by name, phone, area or notes…" className="flex-1" />
        <FilterSelect param="type" allLabel="All types" options={Object.entries(CUSTOMER_TYPE_LABELS).map(([value, label]) => ({ value, label }))} />
        <FilterSelect
          param="salesperson"
          allLabel="All salespeople"
          options={[...salespeople.map((s) => ({ value: s.id, label: s.name })), { value: "none", label: "No salesperson" }]}
        />
        <span className="shrink-0 text-sm text-muted-foreground">{customers.length} results</span>
      </FilterBar>
      <TableCard>
        {customers.length === 0 ? (
          <EmptyState title="No customers match" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Customer</TableHead>
                <TableHead className={TH}>Type</TableHead>
                <TableHead className={TH}>Phone</TableHead>
                <TableHead className={TH}>Area · Salesperson</TableHead>
                <TableHead className={cn(TH, "text-right")}>Terms</TableHead>
                <TableHead className={cn(TH, "text-right")}>Orders</TableHead>
                <TableHead className={cn(TH, "text-right")}>Unpaid balance</TableHead>
                <TableHead className={TH}>Status</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((c) => {
                const mine = orders.filter((o) => o.customerId === c.id);
                const open = mine.filter((o) => o.paymentStatus && (OPEN_STATUSES as readonly string[]).includes(o.paymentStatus));
                const owed = sumByCurrency(open, (o) => o.currency, (o) => o.balance);
                const overdue = open.some((o) => o.paymentStatus === "overdue");
                return (
                  <TableRow key={c.id} className={cn(!c.active && "opacity-55")}>
                    <TableCell className={TD}>
                      <p className="text-[15px] font-medium">{c.name}</p>
                      {c.notes ? <p className="max-w-xs truncate text-xs text-muted-foreground">{c.notes}</p> : null}
                    </TableCell>
                    <TableCell className={TD}>
                      <Pill tone="gray" dot={false} className="rounded-md font-medium">
                        {CUSTOMER_TYPE_LABELS[c.type] ?? c.type}
                      </Pill>
                    </TableCell>
                    <TableCell className={cn(TD, "font-mono text-[13px]")}>{c.phone ?? "—"}</TableCell>
                    <TableCell className={TD}>
                      <p className="text-sm">{c.area ?? "—"}</p>
                      <p className="text-xs text-muted-foreground">{c.salesperson_id ? (nameOf.get(c.salesperson_id) ?? "—") : "No salesperson"}</p>
                    </TableCell>
                    <TableCell className={cn(TD, "num text-right")}>{c.terms_days ? `${c.terms_days} days` : "On confirmation"}</TableCell>
                    <TableCell className={cn(TD, "num text-right")}>{mine.length}</TableCell>
                    <TableCell className={cn(TD, "text-right", overdue && "font-semibold text-red-600")}>
                      <MoneyByCurrency totals={owed} className="items-end" />
                      {overdue ? <span className="text-[11px] font-medium">overdue</span> : null}
                    </TableCell>
                    <TableCell className={TD}>
                      <ActiveBadge active={c.active} />
                    </TableCell>
                    <TableCell className={cn(TD, "text-right")}>
                      <CustomerDialog
                        salespeople={salespeople}
                        existing={customersRes.data ?? []}
                        customer={{
                          id: c.id,
                          name: c.name,
                          phone: c.phone,
                          type: c.type,
                          termsDays: c.terms_days,
                          notes: c.notes,
                          active: c.active,
                          area: c.area,
                          salespersonId: c.salesperson_id,
                        }}
                      />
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
