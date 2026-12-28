"use server";

import { authorize } from "@/lib/auth";
import { type ActionResult, fromDbError, fromZodError, success } from "@/lib/action-result";
import { createClient } from "@/lib/db/server";
import { formatMonth, formatNumber } from "@/lib/format";
import { formToObject } from "@/lib/validation/common";
import { markPaidSchema, payRateSchema, payWarningSchema } from "@/lib/validation/pay";
import { reasonSchema } from "@/lib/validation/sales";
import { revalidateAll } from "./revalidate";

// OWNER ONLY (Phase 8c). The database refuses everyone else as well, and works
// every amount out itself: nothing here sends a number of boxes or a salary.

/** A rate is never edited: a new row counts from its month on, and earlier months keep theirs. */
export async function savePayRate(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner");
  if (!auth.ok) return auth;
  const parsed = payRateSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  const db = await createClient();
  const { error } = await db.from("pay_rates").insert({ ...v, salesperson_id: v.salesperson_id ?? null });
  if (error) return fromDbError(error);

  revalidateAll();
  return success(`Rate saved: it counts from ${formatMonth(v.from_month)}`);
}

/** Above how many boxes a month the page suggests a lower rate. */
export async function savePayWarning(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner");
  if (!auth.ok) return auth;
  const parsed = payWarningSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const db = await createClient();
  const { data, error } = await db.from("pay_settings").update(parsed.data).eq("singleton", true).select("id");
  if (error) return fromDbError(error);
  if (!data.length) return fromDbError({ code: "42501", message: "permission denied" });

  revalidateAll();
  return success(`You are warned above ${formatNumber(parsed.data.warn_boxes)} boxes a month`);
}

export async function markPayPaid(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner");
  if (!auth.ok) return auth;
  const parsed = markPaidSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  const db = await createClient();
  const { error } = await db.rpc("mark_pay_paid", {
    p_salesperson_id: v.salesperson_id,
    p_month: v.month,
    p_pay_usd: v.pay_usd,
    p_pay_khr: v.pay_khr,
  });
  // Also after a refusal: an order may have come in, and the page then shows the new numbers.
  revalidateAll();
  if (error) return fromDbError(error);
  return success(`${formatMonth(v.month)} is marked as paid`);
}

export async function voidPayStatement(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner");
  if (!auth.ok) return auth;
  const parsed = reasonSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const db = await createClient();
  const { error } = await db.rpc("void_pay_statement", { p_statement_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) return fromDbError(error);
  revalidateAll();
  return success("Payment voided (kept in history)");
}
