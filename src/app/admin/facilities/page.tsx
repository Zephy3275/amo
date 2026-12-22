import { BuildingIcon, CylinderIcon, FactoryIcon, WarehouseIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { FacilityDialog } from "@/components/forms/catalog-dialogs";
import { CapacityRing } from "@/components/meters";
import { PageHeader } from "@/components/page-header";
import { ActiveBadge, Pill } from "@/components/status-badges";
import { EmptyState, TableCard, TD, TH } from "@/components/table-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { FEATURES } from "@/lib/features";
import { fetchTankLevels } from "@/lib/data";
import { FACILITY_TYPE_LABELS, formatLitres, formatNumber } from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Facilities" };

const TYPE_ICON = { storage: WarehouseIcon, blending: CylinderIcon, refinery: FactoryIcon, depot: BuildingIcon } as const;

export default async function FacilitiesPage() {
  await requireRole("owner", "manager");
  if (!FEATURES.stock) notFound(); // hidden while stock is not tracked (lib/features.ts)
  const db = await createClient();
  const [facilitiesRes, tanks] = await Promise.all([db.from("facilities").select("*").order("code"), fetchTankLevels(db)]);
  if (facilitiesRes.error) throw new Error(facilitiesRes.error.message);
  const facilities = facilitiesRes.data ?? [];

  // Capacity is not stored on the facility: it is the sum of its tanks.
  const stats = new Map<string, { capacity: number; volume: number; tanks: number }>();
  for (const t of tanks) {
    const s = stats.get(t.facilityId) ?? { capacity: 0, volume: 0, tanks: 0 };
    s.capacity += t.capacity;
    s.volume += t.volume;
    s.tanks += 1;
    stats.set(t.facilityId, s);
  }
  const totalCapacity = tanks.reduce((s, t) => s + t.capacity, 0);
  const active = facilities.filter((f) => f.active).length;

  return (
    <>
      <PageHeader
        title="Facilities"
        subtitle={`${facilities.length} facilities · ${active} active · ${formatLitres(totalCapacity)} capacity`}
        actions={<FacilityDialog />}
      />
      <TableCard>
        {facilities.length === 0 ? (
          <EmptyState title="No facilities yet" hint="Add your first storage terminal, blending plant or refinery." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Code</TableHead>
                <TableHead className={TH}>Name</TableHead>
                <TableHead className={TH}>Type</TableHead>
                <TableHead className={TH}>Location</TableHead>
                <TableHead className={TH}>Capacity</TableHead>
                <TableHead className={cn(TH, "text-center")}>Tanks</TableHead>
                <TableHead className={TH}>Status</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {facilities.map((f) => {
                const s = stats.get(f.id) ?? { capacity: 0, volume: 0, tanks: 0 };
                const Icon = TYPE_ICON[f.type as keyof typeof TYPE_ICON] ?? BuildingIcon;
                return (
                  <TableRow key={f.id}>
                    <TableCell className={cn(TD, "font-mono text-[13px] text-muted-foreground")}>{f.code}</TableCell>
                    <TableCell className={cn(TD, "text-[15px] font-medium")}>{f.name}</TableCell>
                    <TableCell className={TD}>
                      <span className="inline-flex items-center gap-2">
                        <Icon className="size-4 text-muted-foreground" aria-hidden />
                        <Pill tone="gray" dot={false} className="rounded-md font-medium">
                          {FACILITY_TYPE_LABELS[f.type] ?? f.type}
                        </Pill>
                      </span>
                    </TableCell>
                    <TableCell className={TD}>{f.location ?? "—"}</TableCell>
                    <TableCell className={TD}>
                      <div className="flex items-center gap-3">
                        <CapacityRing fraction={s.capacity ? s.volume / s.capacity : 0} />
                        <div className="leading-tight">
                          <p className="num font-semibold">{formatNumber(s.volume)}</p>
                          <p className="num text-xs text-muted-foreground">/ {formatLitres(s.capacity)}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className={cn(TD, "text-center")}>
                      <span className="num inline-grid min-w-7 place-items-center rounded-full bg-muted px-2 py-0.5 text-sm font-medium">{s.tanks}</span>
                    </TableCell>
                    <TableCell className={TD}>
                      <ActiveBadge active={f.active} />
                    </TableCell>
                    <TableCell className={cn(TD, "text-right")}>
                      <FacilityDialog facility={{ id: f.id, code: f.code, name: f.name, type: f.type, location: f.location, active: f.active }} />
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
