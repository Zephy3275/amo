import { DownloadIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MovementDialog } from "@/components/forms/movement-form";
import { FilterSelect, SearchInput } from "@/components/list-controls";
import { PageHeader } from "@/components/page-header";
import { MovementTypeBadge } from "@/components/status-badges";
import { EmptyState, FilterBar, TableCard, TD, TH } from "@/components/table-card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { FEATURES } from "@/lib/features";
import { param } from "@/lib/data";
import { formatDateTime, formatQty } from "@/lib/format";
import { loadFormOptions } from "@/lib/options";
import { movementRoute } from "@/lib/stock";
import { createClient } from "@/lib/db/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Movements" };

const TYPES = ["IN", "OUT", "TRANSFER", "ADJUSTMENT"] as const;

export default async function MovementsPage(props: PageProps<"/admin/movements">) {
  await requireRole("owner", "manager");
  if (!FEATURES.stock) notFound(); // hidden while stock is not tracked (lib/features.ts)
  const sp = await props.searchParams;
  const q = param(sp.q).toLowerCase();
  const type = param(sp.type);
  const facility = param(sp.facility);

  const db = await createClient();
  let query = db
    .from("stock_movements")
    .select(
      "id, type, qty, reason, created_at, from_tank_id, to_tank_id, product:products(name_en, unit), from_tank:tanks!stock_movements_from_tank_id_fkey(code, facility:facilities(code)), to_tank:tanks!stock_movements_to_tank_id_fkey(code, facility:facilities(code)), facility:facilities(id, code), order:orders(id, code), batch:production_batches(code), author:profiles(full_name)",
    )
    .order("created_at", { ascending: false })
    .limit(300);
  if ((TYPES as readonly string[]).includes(type)) query = query.eq("type", type as (typeof TYPES)[number]);

  const [movesRes, opts] = await Promise.all([query, loadFormOptions(db)]);
  if (movesRes.error) throw new Error(movesRes.error.message);

  const moves = (movesRes.data ?? []).filter(
    (m) =>
      (!facility || m.facility?.code === facility) &&
      (!q ||
        [m.product?.name_en ?? "", m.reason ?? "", m.from_tank?.code ?? "", m.to_tank?.code ?? "", m.order?.code ?? "", m.batch?.code ?? ""].some((s) =>
          s.toLowerCase().includes(q),
        )),
  );

  return (
    <>
      <PageHeader
        title="Movements"
        subtitle="The stock ledger. Every tank level is the sum of these rows; mistakes are fixed with a reversing movement."
        actions={
          <>
            <Button variant="outline" size="lg" asChild>
              <Link href="/api/export/movements" prefetch={false}>
                <DownloadIcon /> Export CSV
              </Link>
            </Button>
            <MovementDialog products={opts.products} tanks={opts.tanks} stock={opts.stock} facilities={opts.facilities} showTanks={FEATURES.tanks} />
          </>
        }
      />
      <FilterBar>
        <SearchInput placeholder="Search product, tank, reason, order or batch…" className="flex-1" />
        <FilterSelect param="type" allLabel="All types" options={TYPES.map((t) => ({ value: t, label: t }))} />
        <FilterSelect param="facility" allLabel="All facilities" options={opts.facilities.map((f) => ({ value: f.code, label: f.code }))} />
      </FilterBar>
      <TableCard>
        {moves.length === 0 ? (
          <EmptyState title="No movements" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Date</TableHead>
                <TableHead className={TH}>Type</TableHead>
                <TableHead className={TH}>Product</TableHead>
                {FEATURES.tanks ? <TableHead className={TH}>From → To</TableHead> : null}
                <TableHead className={TH}>Facility</TableHead>
                <TableHead className={cn(TH, "text-right")}>Qty</TableHead>
                <TableHead className={TH}>Reason / reference</TableHead>
                <TableHead className={TH}>By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {moves.map((m) => {
                const sign = m.type === "IN" || (m.type === "ADJUSTMENT" && m.to_tank_id) ? "+" : m.type === "TRANSFER" ? "" : "−";
                return (
                  <TableRow key={m.id}>
                    <TableCell className={cn(TD, "whitespace-nowrap text-muted-foreground")}>{formatDateTime(m.created_at)}</TableCell>
                    <TableCell className={TD}>
                      <MovementTypeBadge type={m.type} />
                    </TableCell>
                    <TableCell className={TD}>{m.product?.name_en}</TableCell>
                    {FEATURES.tanks ? (
                      <TableCell className={cn(TD, "font-mono text-[13px]")}>{movementRoute(m, true)}</TableCell>
                    ) : null}
                    <TableCell className={cn(TD, "whitespace-nowrap text-muted-foreground")}>
                      {FEATURES.tanks ? m.facility?.code : movementRoute(m, false)}
                    </TableCell>
                    <TableCell
                      className={cn(TD, "num text-right font-medium", sign === "+" && "text-emerald-700", sign === "−" && "text-red-600")}
                    >
                      {sign}
                      {formatQty(Number(m.qty), m.product?.unit)}
                    </TableCell>
                    <TableCell className={cn(TD, "max-w-xs")}>
                      <span className="block truncate">{m.reason ?? "—"}</span>
                      {m.order ? (
                        <Link href={`/admin/orders/${m.order.id}`} className="font-mono text-xs text-blue-700 underline-offset-2 hover:underline">
                          {m.order.code}
                        </Link>
                      ) : null}
                      {m.batch ? <span className="font-mono text-xs text-muted-foreground">{m.batch.code}</span> : null}
                    </TableCell>
                    <TableCell className={cn(TD, "text-muted-foreground")}>{m.author?.full_name ?? "—"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableCard>
      <p className="mt-3 text-xs text-muted-foreground">Showing the latest 300 movements. Export CSV for the full ledger.</p>
    </>
  );
}
