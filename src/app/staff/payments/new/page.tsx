import { getTranslations } from "next-intl/server";
import { PaymentForm } from "@/components/forms/payment-form";
import { PageHeader } from "@/components/page-header";
import { requireRole } from "@/lib/auth";
import { OPEN_STATUSES, param, toOrderBalance } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Record payment" };

export default async function StaffPaymentPage(props: PageProps<"/staff/payments/new">) {
  const user = await requireRole("staff_sales");
  const t = await getTranslations("payment");
  const sp = await props.searchParams;
  const supabase = await createClient();
  const { data } = await supabase
    .from("order_balances")
    .select("*")
    .eq("facility_id", user.profile.facility_id ?? "")
    .in("payment_status", [...OPEN_STATUSES])
    .order("created_at", { ascending: false });
  const orders = (data ?? []).map(toOrderBalance).map((o) => ({
    id: o.id,
    code: o.code,
    customerName: o.customerName ?? "",
    currency: o.currency,
    balance: o.balance,
  }));

  return (
    <>
      <PageHeader title={t("title")} subtitle={t("subtitle")} />
      <div className="max-w-2xl rounded-2xl border bg-card p-6">
        <PaymentForm orders={orders} defaultOrderId={param(sp.order) || undefined} canBackdate={false} />
      </div>
    </>
  );
}
