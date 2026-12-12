import { notFound } from "next/navigation";
import { OrderDetail } from "@/components/order-detail";
import { requireRole } from "@/lib/auth";
import { fetchOrderBundle } from "@/lib/orders";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Order" };

export default async function AdminOrderPage(props: PageProps<"/admin/orders/[id]">) {
  await requireRole("owner", "manager");
  const { id } = await props.params;
  const supabase = await createClient();
  const bundle = await fetchOrderBundle(supabase, id);
  if (!bundle) notFound();
  return <OrderDetail bundle={bundle} basePath="/admin/orders" canBackdate canVoid canCancelConfirmed />;
}
