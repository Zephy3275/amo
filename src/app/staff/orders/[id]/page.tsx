import { notFound } from "next/navigation";
import { OrderDetail } from "@/components/order-detail";
import { requireRole } from "@/lib/auth";
import { fetchOrderBundle } from "@/lib/orders";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Order" };

// RLS returns nothing for orders of another facility, which shows as 404.
export default async function StaffOrderPage(props: PageProps<"/staff/orders/[id]">) {
  await requireRole("staff_sales");
  const { id } = await props.params;
  const supabase = await createClient();
  const bundle = await fetchOrderBundle(supabase, id);
  if (!bundle) notFound();
  return <OrderDetail bundle={bundle} basePath="/staff/orders" backHref="/staff" canBackdate={false} canVoid={false} canCancelConfirmed={false} />;
}
