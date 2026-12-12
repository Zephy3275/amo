import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { type OrderBalance, toOrderBalance } from "@/lib/data";

type DB = SupabaseClient<Database>;

export type OrderItem = {
  id: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  productName: string;
  productNameKm: string | null;
  unit: "L" | "unit";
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
};

/** Everything the order page and the invoice need. RLS limits what is visible (null = not found). */
export async function fetchOrderBundle(supabase: DB, id: string): Promise<OrderBundle | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data: row } = await supabase.from("order_balances").select("*").eq("order_id", id).maybeSingle();
  if (!row) return null;
  const order = toOrderBalance(row);

  const [itemsRes, paymentsRes, movesRes, creatorRes] = await Promise.all([
    supabase
      .from("order_items")
      .select("id, qty, unit_price, line_total, product:products(name_en, name_km, unit), tank:tanks(code)")
      .eq("order_id", id)
      .order("id"),
    supabase
      .from("payments")
      .select("id, amount, currency, method, reference, paid_at, voided_at, void_reason, receiver:profiles(full_name)")
      .eq("order_id", id)
      .order("paid_at"),
    supabase
      .from("stock_movements")
      .select(
        "id, type, qty, created_at, product:products(unit), from_tank:tanks!stock_movements_from_tank_id_fkey(code), to_tank:tanks!stock_movements_to_tank_id_fkey(code)",
      )
      .eq("order_id", id)
      .order("created_at"),
    order.createdBy ? supabase.from("profiles").select("full_name").eq("id", order.createdBy).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  return {
    order,
    items: (itemsRes.data ?? []).map((i) => ({
      id: i.id,
      qty: Number(i.qty),
      unitPrice: Number(i.unit_price),
      lineTotal: Number(i.line_total ?? 0),
      productName: i.product?.name_en ?? "",
      productNameKm: i.product?.name_km ?? null,
      unit: i.product?.unit ?? "L",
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
      receivedBy: p.receiver?.full_name ?? null,
    })),
    movements: (movesRes.data ?? []).map((m) => ({
      id: m.id,
      type: m.type,
      qty: Number(m.qty),
      createdAt: m.created_at,
      tank: m.from_tank?.code ?? m.to_tank?.code ?? null,
      unit: m.product?.unit ?? null,
    })),
    createdByName: creatorRes.data?.full_name ?? null,
  };
}
