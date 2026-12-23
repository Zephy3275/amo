import { getTranslations } from "next-intl/server";
import { OrderForm } from "@/components/forms/order-form";
import { PageHeader } from "@/components/page-header";
import { requireRole } from "@/lib/auth";
import { FEATURES } from "@/lib/features";
import { loadFormOptions } from "@/lib/options";
import { createClient } from "@/lib/db/server";

export const metadata = { title: "New order" };

export default async function StaffNewOrderPage() {
  const user = await requireRole("staff_sales");
  const t = await getTranslations("order");
  const db = await createClient();
  const opts = await loadFormOptions(db, { withCustomers: true, withStock: FEATURES.stock });
  const facilityId = user.profile.facility_id;
  return (
    <>
      <PageHeader title={t("newTitle")} subtitle={t("newSubtitle")} />
      <OrderForm
        customers={opts.customers}
        facilities={opts.facilities.filter((f) => f.id === facilityId)}
        products={opts.products}
        tanks={opts.tanks.filter((tk) => tk.facilityId === facilityId)}
        stock={opts.stock.filter((s) => s.facilityId === facilityId)}
        khrPerUsd={opts.khrPerUsd}
        fixedFacilityId={facilityId}
        detailBase="/staff/orders"
        showStock={FEATURES.stock}
        showTanks={FEATURES.tanks}
        canDiscount={false}
        userId={user.id}
      />
    </>
  );
}
