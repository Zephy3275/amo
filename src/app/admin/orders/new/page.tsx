import { OrderForm } from "@/components/forms/order-form";
import { PageHeader } from "@/components/page-header";
import { requireRole } from "@/lib/auth";
import { loadFormOptions } from "@/lib/options";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "New order" };

export default async function NewOrderPage() {
  await requireRole("owner", "manager");
  const supabase = await createClient();
  const opts = await loadFormOptions(supabase, { withCustomers: true });
  return (
    <>
      <PageHeader
        title="New order"
        subtitle="Bulk lines: product + tank + litres. Packaged lines: product + units. Confirming takes the stock out of the tank."
      />
      <OrderForm customers={opts.customers} facilities={opts.facilities} products={opts.products} tanks={opts.tanks} detailBase="/admin/orders" />
    </>
  );
}
