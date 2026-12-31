import { MapPinIcon } from "lucide-react";
import { CustomerDialog } from "@/components/forms/customer-dialog";
import { OwnerCustomersSwitch } from "@/components/forms/owner-customers-switch";
import type { CustomerRow } from "@/components/forms/types";
import { FilterSelect, SearchInput } from "@/components/list-controls";
import { MoneyByCurrency, sumByCurrency } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { Pill } from "@/components/status-badges";
import { EmptyState, FilterBar, TableCard, TD, TH } from "@/components/table-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { OPEN_STATUSES, param, toOrderBalance } from "@/lib/data";
import { CUSTOMER_TYPE_LABELS } from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { mapHref } from "@/lib/maps";
import { fetchCustomers, loadMe, loadSalespeople } from "@/lib/options";
import { phoneMatches, telHref } from "@/lib/phone";
import { fetchSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";

export const metadata = { title: "Customers" };

export default async function CustomersPage(props: PageProps<"/admin/customers">) {
  const user = await requireRole("owner", "manager");
  const isOwner = user.profile.role === "owner";
  const sp = await props.searchParams;
  const q = param(sp.q).toLowerCase();
  const type = param(sp.type);
  const person = param(sp.salesperson);

  const db = await createClient();
  const [all, ordersRes, people, me, profilesRes, settings] = await Promise.all([
    fetchCustomers(db),
    db.from("order_balances").select("*").in("status", ["confirmed", "delivered"]),
    loadSalespeople(db),
    loadMe(db, user),
    db.from("profiles").select("id, full_name"), // also the names of people who left
    isOwner ? fetchSettings(db) : Promise.resolve(null),
  ]);
  const nameOf = new Map((profilesRes.data ?? []).map((p) => [p.id, p.full_name]));
  const orders = (ordersRes.data ?? []).map(toOrderBalance);

  const hasPerson = (c: CustomerRow) =>
    person === "none"
      ? !c.salespersonId && !c.sharedWith.length && !c.forEveryone
      : person === "everyone"
        ? c.forEveryone
        : c.salespersonId === person || c.sharedWith.includes(person);
  const customers = all.filter(
    (c) =>
      (!type || c.type === type) &&
      (!person || hasPerson(c)) &&
      (!q || [c.name, c.notes ?? "", c.area ?? "", c.address ?? ""].some((s) => s.toLowerCase().includes(q)) || phoneMatches(q, c.phone, c.phone2)),
  );

  return (
    <>
      <PageHeader title="Customers" subtitle={`${all.length} customers`} actions={<CustomerDialog people={people} me={me} existing={all} />} />
      <FilterBar>
        <SearchInput placeholder="Search by name, phone, area, address or notes…" className="flex-1" />
        <FilterSelect param="type" allLabel="All types" options={Object.entries(CUSTOMER_TYPE_LABELS).map(([value, label]) => ({ value, label }))} />
        <FilterSelect
          param="salesperson"
          allLabel="All salespeople"
          options={[...people.map((s) => ({ value: s.id, label: s.name })), { value: "everyone", label: "Everyone (walk-in)" }, { value: "none", label: "No salesperson" }]}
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
                <TableHead className={cn(TH, "text-right")}>Orders</TableHead>
                <TableHead className={cn(TH, "text-right")}>Unpaid balance</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((c) => {
                const mine = orders.filter((o) => o.customerId === c.id);
                const open = mine.filter((o) => o.paymentStatus && (OPEN_STATUSES as readonly string[]).includes(o.paymentStatus));
                const owed = sumByCurrency(open, (o) => o.currency, (o) => o.balance);
                const overdue = open.some((o) => o.paymentStatus === "overdue");
                const phones = [c.phone, c.phone2].filter((p): p is string => Boolean(p));
                const map = mapHref(c);
                return (
                  <TableRow key={c.id} className={cn(!c.active && "opacity-55")}>
                    <TableCell className={TD}>
                      <p className="text-[15px] font-medium">
                        {c.name}
                        {c.active ? null : <span className="ml-2 text-xs font-normal text-muted-foreground">(inactive)</span>}
                      </p>
                      {map ? (
                        <a
                          href={map}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex max-w-xs items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                        >
                          <MapPinIcon className="size-3.5 shrink-0" /> <span className="truncate">{c.address ?? "Map"}</span>
                        </a>
                      ) : null}
                      {c.termsDays ? <p className="text-xs text-muted-foreground">Pays within {c.termsDays} days</p> : null}
                      {c.notes ? <p className="max-w-xs truncate text-xs text-muted-foreground">{c.notes}</p> : null}
                    </TableCell>
                    <TableCell className={TD}>
                      <Pill tone="gray" dot={false} className="rounded-md font-medium">
                        {CUSTOMER_TYPE_LABELS[c.type] ?? c.type}
                      </Pill>
                    </TableCell>
                    <TableCell className={cn(TD, "font-mono text-[13px]")}>
                      {phones.length
                        ? phones.map((phone) => (
                            <a key={phone} href={telHref(phone) ?? undefined} className="block hover:underline">
                              {phone}
                            </a>
                          ))
                        : "—"}
                    </TableCell>
                    <TableCell className={TD}>
                      <p className="text-sm">{c.area ?? "—"}</p>
                      <p className="text-xs text-muted-foreground">
                        {c.forEveryone ? "Everyone (walk-in)" : c.salespersonId ? (nameOf.get(c.salespersonId) ?? "—") : c.sharedWith.length ? null : "No salesperson"}
                      </p>
                      {c.sharedWith.length ? (
                        <p className="max-w-44 text-xs whitespace-normal text-muted-foreground">Shared with {c.sharedWith.map((id) => nameOf.get(id) ?? "—").join(", ")}</p>
                      ) : null}
                    </TableCell>
                    <TableCell className={cn(TD, "num text-right")}>{mine.length}</TableCell>
                    <TableCell className={cn(TD, "text-right", overdue && "font-semibold text-red-600")}>
                      <MoneyByCurrency totals={owed} className="items-end" />
                      {overdue ? <span className="text-[11px] font-medium">overdue</span> : null}
                    </TableCell>
                    <TableCell className={cn(TD, "text-right")}>
                      <CustomerDialog people={people} me={me} existing={all} customer={c} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableCard>
      {settings && people.some((p) => p.role === "manager") ? <OwnerCustomersSwitch on={settings.managersSeeOwnerCustomers} /> : null}
    </>
  );
}
