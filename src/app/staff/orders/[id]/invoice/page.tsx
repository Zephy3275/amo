import { notFound } from "next/navigation";
import { Invoice } from "@/components/invoice";
import { requireRole } from "@/lib/auth";
import { fetchOrderBundle } from "@/lib/orders";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Receipt" };

export default async function StaffInvoicePage(props: PageProps<"/staff/orders/[id]/invoice">) {
  await requireRole("staff_sales");
  const { id } = await props.params;
  const supabase = await createClient();
  const bundle = await fetchOrderBundle(supabase, id);
  if (!bundle || bundle.order.status === "draft") notFound();
  return <Invoice bundle={bundle} backHref={`/staff/orders/${id}`} />;
}
