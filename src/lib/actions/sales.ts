"use server";

import { z } from "zod";
import { authorize } from "@/lib/auth";
import { type ActionResult, failure, fromDbError, fromZodError, success } from "@/lib/action-result";
import { createClient } from "@/lib/supabase/server";
import { formToObject } from "@/lib/validation/common";
import { type OrderInput, orderSchema, paymentSchema, reasonSchema } from "@/lib/validation/sales";
import { revalidateAll } from "./revalidate";

const uuid = z.uuid();

/** Create an order with its lines in one transaction; optionally confirm it. */
export async function createOrder(input: OrderInput): Promise<ActionResult<{ id: string; code: string }>> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  const parsed = orderSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  const supabase = await createClient();
  const { data: orderId, error } = await supabase.rpc("create_order", {
    p_customer_id: v.customer_id,
    p_facility_id: v.facility_id,
    p_currency: v.currency,
    p_items: v.lines.map((l) => ({ product_id: l.product_id, tank_id: l.tank_id ?? null, qty: l.qty })),
    p_discount: v.discount,
    p_notes: v.notes,
    p_confirm: v.confirm,
  });
  if (error) return fromDbError(error);

  const { data: order } = await supabase.from("orders").select("code").eq("id", orderId).maybeSingle();
  const code = order?.code ?? "";
  revalidateAll();
  return success(v.confirm ? `Order ${code} confirmed` : `Draft ${code} saved`, { id: orderId, code });
}

export async function confirmOrder(id: string): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return failure("Invalid order");
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_order", { p_order_id: id });
  if (error) return fromDbError(error);
  revalidateAll();
  return success("Order confirmed. Stock has left the tank.");
}

export async function markDelivered(id: string): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return failure("Invalid order");
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_order_delivered", { p_order_id: id });
  if (error) return fromDbError(error);
  revalidateAll();
  return success("Order marked as delivered");
}

export async function cancelOrder(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  const parsed = reasonSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_order", { p_order_id: parsed.data.id, p_reason: parsed.data.reason });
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

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_payment", {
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
  const supabase = await createClient();
  const { error } = await supabase.rpc("void_payment", { p_payment_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) return fromDbError(error);
  revalidateAll();
  return success("Payment voided (kept in history)");
}
