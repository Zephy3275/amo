import Link from "next/link";
import { notFound } from "next/navigation";
import { BatchActions, BatchDialog } from "@/components/forms/batch-forms";
import { MovementDialog } from "@/components/forms/movement-form";
import { FilterSelect, SearchInput } from "@/components/list-controls";
import { PageHeader } from "@/components/page-header";
import { BatchStatusBadge } from "@/components/status-badges";
import { EmptyState, FilterBar, TableCard, TD, TH } from "@/components/table-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { FEATURES } from "@/lib/features";
import { param } from "@/lib/data";
import { formatDate, formatLitres, formatNumber, khDayStartISO } from "@/lib/format";
import { loadFormOptions } from "@/lib/options";
import { createClient } from "@/lib/db/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Production" };

const STATUS_OPTIONS = [
  { value: "scheduled", label: "Scheduled" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

export default async function ProductionPage(props: PageProps<"/admin/production">) {
  await requireRole("owner", "manager");
  if (!FEATURES.production) notFound(); // hidden for go-live (lib/features.ts)
  const sp = await props.searchParams;
  const q = param(sp.q).toLowerCase();
  const status = param(sp.status);

  const db = await createClient();
  const [batchesRes, opts, movesToday] = await Promise.all([
    db
      .from("production_batches")
      .select(
        "id, code, status, target_qty, actual_qty, scheduled_for, completed_at, created_at, output_tank_id, facility:facilities(code, name), product:products(name_en), output_tank:tanks(code), supervisor:profiles(full_name)",
      )
      .order("created_at", { ascending: false }),
    loadFormOptions(db),
    db.from("stock_movements").select("id", { count: "exact", head: true }).gte("created_at", khDayStartISO(0)),
  ]);
  if (batchesRes.error) throw new Error(batchesRes.error.message);
  const batches = batchesRes.data ?? [];

  const completed = batches.filter((b) => b.status === "completed");
  const produced = completed.reduce((s, b) => s + Number(b.actual_qty ?? 0), 0);
  const shown = batches.filter(
    (b) =>
      (!status || b.status === status) &&
      (!q || [b.code, b.product?.name_en ?? "", b.facility?.name ?? "", b.supervisor?.full_name ?? ""].some((s) => s.toLowerCase().includes(q))),
  );

  const stats = [
    { label: "Completed Batches", value: formatNumber(completed.length), cls: "" },
    { label: "In Progress", value: formatNumber(batches.filter((b) => b.status === "in_progress").length), cls: "text-blue-700" },
    { label: "Scheduled", value: formatNumber(batches.filter((b) => b.status === "scheduled").length), cls: "" },
    { label: "Total Produced", value: formatLitres(produced), cls: "text-emerald-700" },
    { label: "Movements Today", value: formatNumber(movesToday.count ?? 0), cls: "" },
  ];

  return (
    <>
      <PageHeader
        title="Production"
        subtitle="Track batches. Completing a batch adds its output to the tank as an IN movement."
        actions={
          <>
            <MovementDialog products={opts.products} tanks={opts.tanks} stock={opts.stock} facilities={opts.facilities} showTanks={FEATURES.tanks} />
            <BatchDialog facilities={opts.facilities} products={opts.products} tanks={opts.tanks} />
          </>
        }
      />
      <div className="mb-7 flex flex-wrap gap-x-12 gap-y-4 border-b pb-6">
        {stats.map((s) => (
          <div key={s.label}>
            <p className="text-sm text-muted-foreground">{s.label}</p>
            <p className={cn("mt-1 text-[28px] font-bold leading-none", s.cls)}>{s.value}</p>
          </div>
        ))}
      </div>
      <FilterBar>
        <SearchInput placeholder="Search batch, product, facility, supervisor…" className="flex-1" />
        <FilterSelect param="status" allLabel="All Status" options={STATUS_OPTIONS} />
        <span className="shrink-0 text-sm text-muted-foreground">{shown.length} results</span>
      </FilterBar>
      <TableCard>
        {shown.length === 0 ? (
          <EmptyState title="No batches" hint="Schedule one with “New Batch”." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Batch</TableHead>
                <TableHead className={TH}>Facility</TableHead>
                <TableHead className={TH}>Product</TableHead>
                <TableHead className={TH}>Output tank</TableHead>
                <TableHead className={cn(TH, "text-right")}>Target</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actual</TableHead>
                <TableHead className={cn(TH, "text-right")}>Yield</TableHead>
                <TableHead className={cn(TH, "text-center")}>Status</TableHead>
                <TableHead className={cn(TH, "text-right")}>Date</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((b) => {
                const target = Number(b.target_qty);
                const actual = b.actual_qty == null ? null : Number(b.actual_qty);
                const yieldPct = actual != null && target > 0 ? Math.round((actual / target) * 100) : null;
                return (
                  <TableRow key={b.id}>
                    <TableCell className={cn(TD, "font-mono text-[13px] font-medium")}>{b.code}</TableCell>
                    <TableCell className={cn(TD, "text-muted-foreground")}>{b.facility?.name}</TableCell>
                    <TableCell className={TD}>{b.product?.name_en}</TableCell>
                    <TableCell className={cn(TD, "font-mono text-[13px] text-muted-foreground")}>{b.output_tank?.code ?? "—"}</TableCell>
                    <TableCell className={cn(TD, "num text-right")}>{formatNumber(target)}</TableCell>
                    <TableCell className={cn(TD, "num text-right")}>{actual == null ? "—" : formatNumber(actual)}</TableCell>
                    <TableCell className={cn(TD, "num text-right font-semibold", yieldPct != null && "text-emerald-700")}>
                      {yieldPct == null ? <span className="font-normal text-muted-foreground">—</span> : `${yieldPct}%`}
                    </TableCell>
                    <TableCell className={cn(TD, "text-center")}>
                      <BatchStatusBadge status={b.status} />
                    </TableCell>
                    <TableCell className={cn(TD, "text-right text-muted-foreground")}>
                      {formatDate(b.completed_at ?? b.scheduled_for ?? b.created_at)}
                    </TableCell>
                    <TableCell className={cn(TD, "text-right")}>
                      <BatchActions id={b.id} code={b.code} status={b.status} target={target} hasOutputTank={!!b.output_tank_id} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableCard>
      <p className="mt-3 text-xs text-muted-foreground">
        Batches are never deleted; cancel instead. See every resulting stock change on the{" "}
        <Link href="/admin/movements" className="underline underline-offset-2">
          Movements
        </Link>{" "}
        page.
      </p>
    </>
  );
}
