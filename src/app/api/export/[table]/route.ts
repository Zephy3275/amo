import type { NextRequest } from "next/server";
import { authorize } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import { type CsvColumn, toCsv } from "@/lib/csv";
import { khDate } from "@/lib/format";
import { createClient } from "@/lib/db/server";

// CSV export for owner/manager. Runs as the signed-in user, so RLS still
// applies (and cost data is never part of these exports).

const PAGE = 1000; // PostgREST returns at most 1000 rows per request

async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/export/[table]">) {
  const auth = await authorize("owner", "manager");
  if (!auth.ok) return new Response(auth.error, { status: 403 });

  const { table } = await ctx.params;
  const db = await createClient();
  let csv: string;

  if (table === "orders") {
    const rows = await fetchAll((from, to) =>
      db.from("order_balances").select("*").order("created_at", { ascending: false }).range(from, to),
    );
    type R = (typeof rows)[number];
    const cols: CsvColumn<R>[] = [
      { header: "order", value: (r) => r.code },
      { header: "created_at", value: (r) => r.created_at },
      { header: "confirmed_at", value: (r) => r.confirmed_at },
      { header: "status", value: (r) => r.status },
      { header: "customer", value: (r) => r.customer_name },
      { header: "facility", value: (r) => r.facility_code },
      { header: "currency", value: (r) => r.currency },
      { header: "litres", value: (r) => r.litres },
      { header: "units", value: (r) => r.units },
      { header: "subtotal", value: (r) => r.subtotal },
      { header: "discount", value: (r) => r.discount },
      { header: "total", value: (r) => r.total },
      { header: "paid", value: (r) => r.paid },
      { header: "balance", value: (r) => r.balance },
      { header: "payment_status", value: (r) => r.payment_status },
      { header: "due_date", value: (r) => r.due_date },
      { header: "days_overdue", value: (r) => r.days_overdue },
    ];
    csv = toCsv(rows, cols);
  } else if (table === "payments") {
    const rows = await fetchAll((from, to) =>
      db
        .from("payments")
        .select("id, amount, currency, method, reference, paid_at, voided_at, void_reason, order:orders(code, customer:customers(name)), receiver:profiles(full_name)")
        .order("paid_at", { ascending: false })
        .range(from, to),
    );
    type R = (typeof rows)[number];
    const cols: CsvColumn<R>[] = [
      { header: "paid_at", value: (r) => r.paid_at },
      { header: "order", value: (r) => r.order?.code },
      { header: "customer", value: (r) => r.order?.customer?.name },
      { header: "currency", value: (r) => r.currency },
      { header: "amount", value: (r) => r.amount },
      { header: "method", value: (r) => r.method },
      { header: "reference", value: (r) => r.reference },
      { header: "received_by", value: (r) => r.receiver?.full_name },
      { header: "voided_at", value: (r) => r.voided_at },
      { header: "void_reason", value: (r) => r.void_reason },
    ];
    csv = toCsv(rows, cols);
  } else if (table === "movements") {
    const rows = await fetchAll((from, to) =>
      db
        .from("stock_movements")
        .select(
          "id, type, qty, reason, created_at, product:products(sku, name_en, unit), from_tank:tanks!stock_movements_from_tank_id_fkey(code), to_tank:tanks!stock_movements_to_tank_id_fkey(code), facility:facilities(code), order:orders(code), batch:production_batches(code), author:profiles(full_name)",
        )
        .order("created_at", { ascending: false })
        .range(from, to),
    );
    type R = (typeof rows)[number];
    const cols: CsvColumn<R>[] = [
      { header: "created_at", value: (r) => r.created_at },
      { header: "type", value: (r) => r.type },
      { header: "sku", value: (r) => r.product?.sku },
      { header: "product", value: (r) => r.product?.name_en },
      { header: "unit", value: (r) => r.product?.unit },
      { header: "qty", value: (r) => r.qty },
      { header: "from_tank", value: (r) => r.from_tank?.code },
      { header: "to_tank", value: (r) => r.to_tank?.code },
      { header: "facility", value: (r) => r.facility?.code },
      { header: "order", value: (r) => r.order?.code },
      { header: "batch", value: (r) => r.batch?.code },
      { header: "reason", value: (r) => r.reason },
      { header: "by", value: (r) => r.author?.full_name },
    ];
    csv = toCsv(rows, cols);
  } else {
    return new Response("Unknown export. Use orders, payments or movements.", { status: 404 });
  }

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${BRAND.short.toLowerCase()}-${table}-${khDate()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
