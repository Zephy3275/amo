import { notFound } from "next/navigation";
import { TankDialog } from "@/components/forms/catalog-dialogs";
import { FilterSelect, SearchInput } from "@/components/list-controls";
import { UtilizationBar } from "@/components/meters";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { TankStatusBadge } from "@/components/status-badges";
import { EmptyState, FilterBar, TableCard, TD, TH } from "@/components/table-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { FEATURES } from "@/lib/features";
import { fetchTankLevels, param } from "@/lib/data";
import { formatLitres, formatNumber, formatPercent } from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Tanks" };

export default async function TanksPage(props: PageProps<"/admin/tanks">) {
  await requireRole("owner", "manager");
  if (!FEATURES.tanks) notFound(); // hidden for go-live (lib/features.ts)
  const sp = await props.searchParams;
  const q = param(sp.q).toLowerCase();
  const facility = param(sp.facility);

  const db = await createClient();
  const [tanks, facilitiesRes, productsRes] = await Promise.all([
    fetchTankLevels(db),
    db.from("facilities").select("id, code, name").order("code"),
    db.from("products").select("id, name_en, unit").eq("unit", "L").eq("active", true).order("name_en"),
  ]);
  const facilities = facilitiesRes.data ?? [];
  const products = (productsRes.data ?? []).map((p) => ({ id: p.id, name: p.name_en }));

  const activeTanks = tanks.filter((t) => t.active);
  const totalVolume = activeTanks.reduce((s, t) => s + t.volume, 0);
  const totalCapacity = activeTanks.reduce((s, t) => s + t.capacity, 0);
  const low = activeTanks.filter((t) => t.low);

  const shown = tanks.filter(
    (t) =>
      (!facility || t.facilityCode === facility) &&
      (!q || [t.code, t.name, t.productName ?? "general"].some((s) => s.toLowerCase().includes(q))),
  );

  return (
    <>
      <PageHeader
        title="Tanks"
        subtitle={`${tanks.length} tanks · ${activeTanks.length - low.length} active · ${low.length} low`}
        actions={<TankDialog facilities={facilities} products={products} />}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard tone="green" label="Total Volume" value={formatLitres(totalVolume).replace(" ", "")} caption={`of ${formatLitres(totalCapacity)} capacity`} />
        <StatCard tone="green" label="Utilization" value={formatPercent(totalCapacity ? totalVolume / totalCapacity : 0)} caption={`${activeTanks.length} active`} />
        <StatCard tone="red" label="Low Stock" value={formatNumber(low.length)} caption={low.length ? low.map((t) => t.code).join(", ") : "none need attention"} />
        <StatCard label="Tanks" value={formatNumber(tanks.length)} caption="total across all facilities" />
      </div>
      <FilterBar>
        <SearchInput placeholder="Search by code, name, or product…" className="flex-1" />
        <FilterSelect param="facility" allLabel="All Facilities" options={facilities.map((f) => ({ value: f.code, label: `${f.code} · ${f.name}` }))} />
        <span className="shrink-0 text-sm text-muted-foreground">
          {shown.length} of {tanks.length} tanks
        </span>
      </FilterBar>
      <TableCard>
        {shown.length === 0 ? (
          <EmptyState title="No tanks match" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Code</TableHead>
                <TableHead className={TH}>Name</TableHead>
                <TableHead className={TH}>Facility</TableHead>
                <TableHead className={TH}>Product</TableHead>
                <TableHead className={cn(TH, "text-right")}>Volume</TableHead>
                <TableHead className={cn(TH, "text-right")}>Capacity</TableHead>
                <TableHead className={cn(TH, "text-center")}>Util.</TableHead>
                <TableHead className={cn(TH, "text-center")}>Status</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((t) => (
                <TableRow key={t.id} className={cn(t.low && t.active && "bg-amber-50/50 shadow-[inset_3px_0_0_0_#f59e0b] hover:bg-amber-50")}>
                  <TableCell className={cn(TD, "font-mono text-[13px] text-muted-foreground")}>{t.code}</TableCell>
                  <TableCell className={cn(TD, "text-[15px] font-medium")}>{t.name}</TableCell>
                  <TableCell className={cn(TD, "text-muted-foreground")}>{t.facilityCode}</TableCell>
                  <TableCell className={cn(TD, !t.productName && "text-muted-foreground")}>{t.productName ?? "General"}</TableCell>
                  <TableCell className={cn(TD, "num text-right font-mono text-[15px]")}>{formatNumber(t.volume)}</TableCell>
                  <TableCell className={cn(TD, "num text-right font-mono text-muted-foreground")}>{formatNumber(t.capacity)}</TableCell>
                  <TableCell className={TD}>
                    <UtilizationBar fraction={t.utilization} low={t.low} />
                  </TableCell>
                  <TableCell className={cn(TD, "text-center")}>
                    <TankStatusBadge low={t.low} active={t.active} />
                  </TableCell>
                  <TableCell className={cn(TD, "text-right")}>
                    <TankDialog
                      tank={{ id: t.id, code: t.code, name: t.name, facilityId: t.facilityId, productId: t.productId, capacity: t.capacity, lowLevel: t.lowLevel, active: t.active }}
                      facilities={facilities}
                      products={products}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
      <p className="mt-3 text-xs text-muted-foreground">
        Volumes are the sum of stock movements. To change a level, record a movement (IN, OUT, TRANSFER or ADJUSTMENT).
      </p>
    </>
  );
}
