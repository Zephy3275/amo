import type { DB } from "@/lib/db/server";
import type { Database } from "@/lib/database.types";
import { type OrderBalance, toOrderBalance } from "@/lib/data";
import { FEATURES } from "@/lib/features";
import { shownPhoto } from "@/lib/photos";

export type OrderItem = {
  id: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  productName: string;
  productNameKm: string | null;
  unit: "L" | "unit";
  /** 1 = single pieces; 6, 24, ... = boxes of that many. */
  packSize: number;
  /** A free sample (price 0). */
  isSample: boolean;
  /** The product's own currency; differs from the order's when the price was converted. */
  productCurrency: "KHR" | "USD" | null;
  tankCode: string | null;
};

export type OrderPayment = {
  id: string;
  amount: number;
  currency: "KHR" | "USD";
  method: Database["public"]["Enums"]["payment_method"];
  reference: string | null;
  paidAt: string;
  voidedAt: string | null;
  voidReason: string | null;
  receivedBy: string | null;
};

export type OrderBundle = {
  order: OrderBalance;
  items: OrderItem[];
  payments: OrderPayment[];
  movements: { id: string; type: string; qty: number; createdAt: string; tank: string | null; unit: "L" | "unit" | null }[];
  createdByName: string | null;
  /** What the order page shows about the customer besides the name and first phone number. */
  customer: { phone2: string | null; address: string | null; mapUrl: string | null; /** As in CustomerRow. */ photo: string | null | undefined };
};

/** The rate an order's prices were converted at, when at least one line was converted. */
export function conversionRate({ order, items }: Pick<OrderBundle, "order" | "items">): number | null {
  return order.khrPerUsd != null && items.some((i) => i.productCurrency && i.productCurrency !== order.currency) ? order.khrPerUsd : null;
}

/** Everything the order page and the invoice need. RLS limits what is visible (null = not found). */
export async function fetchOrderBundle(db: DB, id: string): Promise<OrderBundle | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data: row } = await db.from("order_balances").select("*").eq("order_id", id).maybeSingle();
  if (!row) return null;
  const order = toOrderBalance(row);

  const [itemsRes, paymentsRes, movesRes, creatorRes, customerRes, namesRes] = await Promise.all([
    db
      .from("order_items")
      .select("id, qty, unit_price, line_total, pack_size, is_sample, product:products(name_en, name_km, unit, currency), tank:tanks(code)")
      .eq("order_id", id)
      .order("id"),
    db
      .from("payments")
      .select("id, amount, currency, method, reference, paid_at, received_by, voided_at, void_reason, receiver:profiles(full_name)")
      .eq("order_id", id)
      .order("paid_at"),
    // Stock movements are shown only with stock (FEATURES.stock).
    FEATURES.stock
      ? db
          .from("stock_movements")
          .select(
            "id, type, qty, created_at, product:products(unit), from_tank:tanks!stock_movements_from_tank_id_fkey(code), to_tank:tanks!stock_movements_to_tank_id_fkey(code)",
          )
          .eq("order_id", id)
          .order("created_at")
      : Promise.resolve({ data: [] as never[] }),
    order.createdBy ? db.from("profiles").select("full_name").eq("id", order.createdBy).maybeSingle() : Promise.resolve({ data: null }),
    db.from("customers").select("phone2, address, map_url, photo, for_everyone").eq("id", order.customerId).maybeSingle(),
    // Sales staff can't read other people's profiles; on a shared customer they still see who made the order.
    db.rpc("salespeople_names"),
  ]);
  const nameOf = new Map((namesRes.data ?? []).map((p) => [p.id, p.full_name]));

  return {
    order,
    // Free samples after the sold lines.
    items: [...(itemsRes.data ?? [])].sort((a, b) => Number(a.is_sample) - Number(b.is_sample)).map((i) => ({
      id: i.id,
      qty: Number(i.qty),
      unitPrice: Number(i.unit_price),
      lineTotal: Number(i.line_total ?? 0),
      productName: i.product?.name_en ?? "",
      productNameKm: i.product?.name_km ?? null,
      unit: i.product?.unit ?? "L",
      packSize: i.pack_size,
      isSample: i.is_sample,
      productCurrency: i.product?.currency ?? null,
      tankCode: i.tank?.code ?? null,
    })),
    payments: (paymentsRes.data ?? []).map((p) => ({
      id: p.id,
      amount: Number(p.amount),
      currency: p.currency,
      method: p.method,
      reference: p.reference,
      paidAt: p.paid_at,
      voidedAt: p.voided_at,
      voidReason: p.void_reason,
      receivedBy: p.receiver?.full_name ?? nameOf.get(p.received_by) ?? null,
    })),
    movements: (movesRes.data ?? []).map((m) => ({
      id: m.id,
      type: m.type,
      qty: Number(m.qty),
      createdAt: m.created_at,
      tank: m.from_tank?.code ?? m.to_tank?.code ?? null,
      unit: m.product?.unit ?? null,
    })),
    createdByName: creatorRes.data?.full_name ?? nameOf.get(order.createdBy ?? "") ?? null,
    customer: {
      phone2: customerRes.data?.phone2 ?? null,
      address: customerRes.data?.address ?? null,
      mapUrl: customerRes.data?.map_url ?? null,
      photo: !customerRes.data || customerRes.data.for_everyone ? undefined : shownPhoto(customerRes.data.photo),
    },
  };
}
