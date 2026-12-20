import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { TankCards } from "@/components/tank-cards";
import { requireRole } from "@/lib/auth";
import { FEATURES } from "@/lib/features";
import { fetchTankLevels } from "@/lib/data";
import { formatLitres } from "@/lib/format";
import { createClient } from "@/lib/db/server";

export const metadata = { title: "Tanks" };

export default async function StaffTanksPage() {
  const user = await requireRole("staff_sales", "staff_ops");
  if (!FEATURES.tanks) notFound(); // hidden for go-live (lib/features.ts)
  const t = await getTranslations();
  const db = await createClient();
  const tanks = await fetchTankLevels(db, { facilityId: user.profile.facility_id });
  const volume = tanks.reduce((s, tk) => s + tk.volume, 0);
  const capacity = tanks.reduce((s, tk) => s + tk.capacity, 0);
  return (
    <>
      <PageHeader
        title={t("tanks.title")}
        subtitle={`${user.profile.facility?.name ?? ""} · ${formatLitres(volume)} / ${formatLitres(capacity)} · ${t("tanks.subtitle")}`}
      />
      <TankCards
        tanks={tanks}
        labels={{
          low: t("status.low"),
          active: t("status.active"),
          inactive: t("status.inactive"),
          general: t("tanks.general"),
          free: (qty) => t("tanks.free", { qty }),
        }}
      />
    </>
  );
}
