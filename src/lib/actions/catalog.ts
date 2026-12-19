"use server";

import { authorize } from "@/lib/auth";
import { type ActionResult, fromDbError, fromZodError, success } from "@/lib/action-result";
import { formatRate, khDate } from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { customerSchema, exchangeRateSchema, facilitySchema, productSchema, tankSchema } from "@/lib/validation/catalog";
import { formToObject } from "@/lib/validation/common";
import { revalidateAll } from "./revalidate";

export async function saveFacility(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager");
  if (!auth.ok) return auth;
  const parsed = facilitySchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const { id, ...v } = parsed.data;
  const row = { ...v, location: v.location ?? null };
  const db = await createClient();
  const { error } = id
    ? await db.from("facilities").update(row).eq("id", id)
    : await db.from("facilities").insert(row);
  if (error) return fromDbError(error);

  revalidateAll();
  return success(id ? "Facility updated" : "Facility added");
}

export async function saveProduct(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager");
  if (!auth.ok) return auth;
  const parsed = productSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const { id, cost_price, ...v } = parsed.data;
  const row = { ...v, name_km: v.name_km ?? null };
  const db = await createClient();

  let productId = id;
  if (id) {
    const { error } = await db.from("products").update(row).eq("id", id);
    if (error) return fromDbError(error);
  } else {
    const { data, error } = await db.from("products").insert(row).select("id").single();
    if (error) return fromDbError(error);
    productId = data.id;
  }

  // Cost prices are owner-only (RLS); keep a history, one row per day.
  if (cost_price !== undefined && productId && auth.user.profile.role === "owner") {
    const today = khDate();
    const { data: latest } = await db
      .from("product_costs")
      .select("id, cost_price, currency, effective_from")
      .eq("product_id", productId)
      .order("effective_from", { ascending: false })
      .limit(1)
      .maybeSingle();
    const changed = !latest || Number(latest.cost_price) !== cost_price || latest.currency !== v.currency;
    if (changed) {
      const { error } =
        latest && latest.effective_from === today
          ? await db.from("product_costs").update({ cost_price, currency: v.currency }).eq("id", latest.id)
          : await db.from("product_costs").insert({ product_id: productId, cost_price, currency: v.currency, effective_from: today });
      if (error) return fromDbError(error);
    }
  }

  revalidateAll();
  return success(id ? "Product updated" : "Product created");
}

export async function setProductActive(id: string, active: boolean): Promise<ActionResult> {
  const auth = await authorize("owner", "manager");
  if (!auth.ok) return auth;
  const db = await createClient();
  const { error } = await db.from("products").update({ active }).eq("id", id);
  if (error) return fromDbError(error);
  revalidateAll();
  return success(active ? "Product re-activated" : "Product archived (history is kept)");
}

export async function saveTank(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager");
  if (!auth.ok) return auth;
  const parsed = tankSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const { id, ...v } = parsed.data;
  const row = { ...v, product_id: v.product_id ?? null };
  const db = await createClient();
  const { error } = id
    ? await db.from("tanks").update(row).eq("id", id)
    : await db.from("tanks").insert(row);
  if (error) return fromDbError(error);

  revalidateAll();
  return success(id ? "Tank updated" : "Tank added");
}

export async function saveCustomer(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  const parsed = customerSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const { id, ...v } = parsed.data;
  const row = { ...v, phone: v.phone ?? null, notes: v.notes ?? null };
  const db = await createClient();
  const { error } = id
    ? await db.from("customers").update(row).eq("id", id)
    : await db.from("customers").insert(row);
  if (error) return fromDbError(error);

  revalidateAll();
  return success(id ? "Customer updated" : "Customer added");
}

/**
 * Owner or manager: the riel-per-dollar rate for orders created from now on.
 * A rate is never edited: a new row replaces it, so every order keeps the
 * rate it was made with and the history stays.
 */
export async function setExchangeRate(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager");
  if (!auth.ok) return auth;
  const parsed = exchangeRateSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const db = await createClient();
  const { error } = await db
    .from("exchange_rates")
    .insert({ khr_per_usd: parsed.data.khr_per_usd, note: parsed.data.note ?? null });
  if (error) return fromDbError(error);

  revalidateAll();
  return success(`New orders now use ${formatRate(parsed.data.khr_per_usd)}`);
}
