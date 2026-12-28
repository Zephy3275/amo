import { OrderForm } from "@/components/forms/order-form";
import { PageHeader } from "@/components/page-header";
import { requireRole } from "@/lib/auth";
import { FEATURES } from "@/lib/features";
import { loadFormOptions, loadSalespeople } from "@/lib/options";
import { createClient } from "@/lib/db/server";

export const metadata = { title: "New order" };

export default async function NewOrderPage() {
  const user = await requireRole("owner", "manager");
  const db = await createClient();
  const [opts, people] = await Promise.all([loadFormOptions(db, { withCustomers: true, withStock: FEATURES.stock }), loadSalespeople(db)]);
  return (
    <>
      <PageHeader
        title="New order"
        subtitle={
          !FEATURES.stock
            ? "Pick the customer and currency, tap the products, then type how many. Prices come from the product list."
            : FEATURES.tanks
              ? "Bulk lines: product + tank + litres. Packaged lines: product + units. Confirming takes the stock out of the tank."
              : "Tap the products, then type litres or units. Prices come from the product list; confirming takes the stock out."
        }
      />
      <OrderForm
        customers={opts.customers}
        facilities={opts.facilities}
        products={opts.products}
        tanks={opts.tanks}
        stock={opts.stock}
        khrPerUsd={opts.khrPerUsd}
        detailBase="/admin/orders"
        showStock={FEATURES.stock}
        showTanks={FEATURES.tanks}
        canDiscount
        people={people}
        me={{ id: user.id, boss: true }}
      />
    </>
  );
}
