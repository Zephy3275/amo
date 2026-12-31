import { getTranslations } from "next-intl/server";
import { MyCustomers } from "@/components/my-customers";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/db/server";
import { fetchCustomers, loadMe, loadSalespeople } from "@/lib/options";

export const metadata = { title: "Customers" };

// A salesperson's own and shared customers (Phase 8b), made for a phone. RLS
// returns no others; the walk-in customer is nobody's own, so it isn't listed.
export default async function StaffCustomersPage() {
  const user = await requireRole("staff_sales");
  const t = await getTranslations();
  const db = await createClient();
  const [customers, people, me] = await Promise.all([fetchCustomers(db), loadSalespeople(db), loadMe(db, user)]);
  return (
    <MyCustomers
      title={t("menu.customers")}
      subtitle={t("customers.mySubtitle")}
      customers={customers.filter((c) => !c.forEveryone)}
      people={people}
      me={me}
    />
  );
}
