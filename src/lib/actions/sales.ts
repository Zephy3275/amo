"use server";

import { z } from "zod";
import type { OwnPrice } from "@/components/forms/types";
import { authorize } from "@/lib/auth";
import { type ActionResult, failure, fromDbError, fromZodError, success } from "@/lib/action-result";
import { fetchTankLevels } from "@/lib/data";
import { createClient } from "@/lib/db/server";
import { fetchSettings } from "@/lib/settings";
import { explainStockError, tankPicker } from "@/lib/tanks";
import { formToObject } from "@/lib/validation/common";
import { type OrderInput, orderSchema, paymentSchema, reasonSchema } from "@/lib/validation/sales";
import { revalidateAll } from "./revalidate";

const uuid = z.uuid();

/**
 * Create an order with its lines in one transaction; optionally confirm it.
 * Without a facility the database fills it in (Phase 7b: the staff member's
 * own, else the default). While stock is tracked (app_settings.track_stock),
 * a litre line sent without a tank gets the facility's tank for that product
 * (lib/tanks.ts); while it is off, lines need no tank and nothing is picked.
 */
export async function createOrder(input: OrderInput): Promise<ActionResult<{ id: string; code: string }>> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  const parsed = orderSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;
  // The database refuses this too (orders_discount_rule); say it plainly first.
  const role = auth.user.profile.role;
  if (v.discount > 0 && role !== "owner" && role !== "manager") return failure("Only an owner or manager can give a discount");
  if (v.lines.some((l) => l.price !== undefined) && role !== "owner" && role !== "manager") return failure("Only an owner or manager can set a price");

  const db = await createClient();
  let trackStock: boolean;
  try {
    trackStock = (await fetchSettings(db)).trackStock;
  } catch {
    return failure("Could not read the settings. Please try again.");
  }
  const picker = tankPicker(db);
  const lines = [...v.lines];
  let facilityId = v.facility_id ?? null;
  const untanked = trackStock ? [...new Set(lines.filter((l) => !l.tank_id).map((l) => l.product_id))] : [];
  if (untanked.length) {
    // Tanks are picked at the order's facility: the chosen one, or the one the database will fill in.
    if (!facilityId) {
      const { data } = await db.rpc("order_facility_id");
      if (!data) return failure("No active facility to take the stock from.");
      facilityId = data;
    }
    const at = facilityId;
    const { data: products } = await db.from("products").select("id, name_en, unit").in("id", untanked);
    for (const [i, l] of lines.entries()) {
      const product = products?.find((p) => p.id === l.product_id);
      if (l.tank_id || product?.unit !== "L") continue; // packaged, or the database explains
      const pick = await picker.pick({ facilityId: at, productId: product.id, productName: product.name_en, direction: "out" });
      if (!pick.ok) return failure(pick.error);
      lines[i] = { ...l, tank_id: pick.tankId };
    }
  }

  const { data: orderId, error } = await db.rpc("create_order", {
    p_customer_id: v.customer_id,
    p_facility_id: facilityId,
    p_currency: v.currency,
    p_items: lines.map((l) => ({
      product_id: l.product_id,
      tank_id: l.tank_id ?? null,
      qty: l.qty,
      pack_size: l.pack_size,
      is_sample: l.is_sample,
      ...(l.price !== undefined && !l.is_sample ? { price: l.price } : {}),
    })),
    p_discount: v.discount,
    p_notes: v.notes,
    p_confirm: v.confirm,
  });
  if (error) return fromDbError({ ...error, message: explainStockError(error.message, await picker.seen()) });

  const { data: order } = await db.from("orders").select("code").eq("id", orderId).maybeSingle();
  const code = order?.code ?? "";
  revalidateAll();
  return success(v.confirm ? `Order ${code} confirmed` : `Draft ${code} saved`, { id: orderId, code });
}

/**
 * The owner's own prices from her earlier orders for a customer: the latest one
 * per product and box size, to fill in on the next order (Phase 8d). An order
 * at the list price since then means there is none any more. The order lines
 * are the memory: nothing else is stored.
 */
export async function ownPrices(customerId: string): Promise<OwnPrice[]> {
  const auth = await authorize("owner");
  if (!auth.ok || !uuid.safeParse(customerId).success) return [];
  const db = await createClient();
  const { data: orders } = await db
    .from("orders")
    .select("id, created_at, currency")
    .eq("customer_id", customerId)
    .eq("created_by", auth.user.id)
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(100);
  if (!orders?.length) return [];
  const { data: lines } = await db
    .from("order_items")
    .select("order_id, product_id, pack_size, price_override")
    .in("order_id", orders.map((o) => o.id))
    .eq("is_sample", false);

  // The newest order with that product and box size decides: her price on it, or null at the list price.
  const latest = new Map<string, OwnPrice | null>();
  for (const order of orders) {
    const here = new Map<string, OwnPrice | null>();
    for (const l of (lines ?? []).filter((x) => x.order_id === order.id)) {
      const key = `${l.product_id} ${l.pack_size}`;
      const own = l.price_override === null ? null : { productId: l.product_id, packSize: l.pack_size, price: Number(l.price_override), currency: order.currency, at: order.created_at };
      here.set(key, own ?? here.get(key) ?? null);
    }
    for (const [key, own] of here) if (!latest.has(key)) latest.set(key, own);
  }
  return [...latest.values()].filter((p): p is OwnPrice => p !== null);
}

export async function confirmOrder(id: string): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return failure("Invalid order");
  const db = await createClient();
  const { error } = await db.rpc("confirm_order", { p_order_id: id });
  if (error) {
    const tanks = error.message.includes(" tank ") ? await fetchTankLevels(db).catch(() => []) : [];
    return fromDbError({ ...error, message: explainStockError(error.message, tanks) });
  }
  revalidateAll();
  return success("Order confirmed");
}

export async function markDelivered(id: string): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return failure("Invalid order");
  const db = await createClient();
  const { error } = await db.rpc("mark_order_delivered", { p_order_id: id });
  if (error) return fromDbError(error);
  revalidateAll();
  return success("Order marked as delivered");
}

export async function cancelOrder(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  const parsed = reasonSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const db = await createClient();
  const { error } = await db.rpc("cancel_order", { p_order_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) return fromDbError(error);
  revalidateAll();
  return success("Order cancelled");
}

/** Amount defaults to the full balance in the UI; smaller amounts are partial payments. */
export async function recordPayment(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  const parsed = paymentSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  // Only owners/managers may back-date (the database enforces this too).
  const canBackdate = auth.user.profile.role === "owner" || auth.user.profile.role === "manager";
  const paidAt = canBackdate && v.paid_at ? new Date(`${v.paid_at}:00+07:00`).toISOString() : undefined;

  const db = await createClient();
  const { error } = await db.rpc("record_payment", {
    p_order_id: v.order_id,
    p_amount: v.amount,
    p_method: v.method,
    p_reference: v.reference,
    p_paid_at: paidAt,
  });
  if (error) return fromDbError(error);

  revalidateAll();
  return success("Payment recorded");
}

export async function voidPayment(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager");
  if (!auth.ok) return auth;
  const parsed = reasonSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const db = await createClient();
  const { error } = await db.rpc("void_payment", { p_payment_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) return fromDbError(error);
  revalidateAll();
  return success("Payment voided (kept in history)");
}
