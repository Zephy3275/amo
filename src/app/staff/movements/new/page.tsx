import { getTranslations } from "next-intl/server";
import { MovementForm } from "@/components/forms/movement-form";
import { PageHeader } from "@/components/page-header";
import { MovementTypeBadge } from "@/components/status-badges";
import { requireRole } from "@/lib/auth";
import { formatDateTime, formatQty } from "@/lib/format";
import { loadFormOptions } from "@/lib/options";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Record movement" };

export default async function StaffMovementPage() {
  const user = await requireRole("staff_ops");
  const t = await getTranslations("movement");
  const supabase = await createClient();
  const facilityId = user.profile.facility_id;
  const [opts, recentRes] = await Promise.all([
    loadFormOptions(supabase),
    supabase
      .from("stock_movements")
      .select("id, type, qty, reason, created_at, product:products(name_en, unit), from_tank:tanks!stock_movements_from_tank_id_fkey(code), to_tank:tanks!stock_movements_to_tank_id_fkey(code)")
      .eq("facility_id", facilityId ?? "")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  return (
    <>
      <PageHeader title={t("title")} subtitle={t("subtitle")} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,640px)_1fr]">
        <div className="rounded-2xl border bg-card p-6">
          <MovementForm products={opts.products} tanks={opts.tanks} facilities={opts.facilities} fixedFacilityId={facilityId} />
        </div>
        <div className="rounded-2xl border bg-card p-6">
          <h2 className="mb-3 font-semibold">{t("recent")}</h2>
          <ul className="divide-y">
            {(recentRes.data ?? []).map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <MovementTypeBadge type={m.type} label={t(`types.${m.type}`)} />
                    <span className="truncate font-medium">{m.product?.name_en}</span>
                  </div>
                  <p className="mt-1 truncate text-xs text-muted-foreground">
                    {m.from_tank?.code ?? "·"} → {m.to_tank?.code ?? "·"} · {m.reason ?? ""}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="num font-medium">{formatQty(Number(m.qty), m.product?.unit)}</p>
                  <p className="text-xs text-muted-foreground">{formatDateTime(m.created_at)}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
