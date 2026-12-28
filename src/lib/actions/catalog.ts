"use server";

import { authorize } from "@/lib/auth";
import { type ActionResult, fromDbError, fromZodError, success } from "@/lib/action-result";
import { formatRate, khDate } from "@/lib/format";
import { createClient, type DB } from "@/lib/db/server";
import { customerSchema, exchangeRateSchema, facilitySchema, type ProductInput, productSchema, tankSchema } from "@/lib/validation/catalog";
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

  const { id, cost_price, boxes, ...v } = parsed.data;
  // Boxes only: there is no price for a single piece.
  const row = { ...v, sell_price: v.boxes_only ? 0 : v.sell_price, name_km: v.name_km ?? null, pack_litres: v.pack_litres ?? null };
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

  if (productId) {
    const error = await syncBoxes(db, productId, v.unit === "unit" ? boxes : []);
    if (error) return fromDbError(error);
  }

  revalidateAll();
  return success(id ? "Product updated" : "Product created");
}

/**
 * Makes a product's box sizes (pieces only) and their lower prices match the
 * form: adds new ones, updates prices, switches off the ones taken away. Never
 * deletes: old order lines still say "box of 24". Returns the first error.
 */
async function syncBoxes(db: DB, productId: string, boxes: ProductInput["boxes"]) {
  const { data: existing, error: readError } = await db
    .from("product_boxes")
    .select("id, bottles, box_price, active, tiers:product_box_tiers(id, min_boxes, box_price, active)")
    .eq("product_id", productId);
  if (readError) return readError;

  const wanted = new Map(boxes.map((b) => [b.bottles, b]));
  const newTiers: { box_id: string; min_boxes: number; box_price: number }[] = [];
  for (const box of existing) {
    const want = wanted.get(box.bottles);
    wanted.delete(box.bottles);
    if (!want) {
      if (!box.active) continue;
      const { error } = await db.from("product_boxes").update({ active: false }).eq("id", box.id);
      if (error) return error;
      continue;
    }
    const current = box.box_price === null ? null : Number(box.box_price);
    if (!box.active || current !== want.price) {
      const { error } = await db.from("product_boxes").update({ box_price: want.price, active: true }).eq("id", box.id);
      if (error) return error;
    }
    const steps = new Map(want.tiers.map((t) => [t.from, t.price]));
    for (const tier of box.tiers) {
      const price = steps.get(tier.min_boxes);
      steps.delete(tier.min_boxes);
      if (price === undefined ? !tier.active : tier.active && Number(tier.box_price) === price) continue;
      const { error } = await db
        .from("product_box_tiers")
        .update(price === undefined ? { active: false } : { box_price: price, active: true })
        .eq("id", tier.id);
      if (error) return error;
    }
    for (const [from, price] of steps) newTiers.push({ box_id: box.id, min_boxes: from, box_price: price });
  }

  if (wanted.size) {
    const { data: added, error } = await db
      .from("product_boxes")
      .insert([...wanted.values()].map((b) => ({ product_id: productId, bottles: b.bottles, box_price: b.price })))
      .select("id, bottles");
    if (error) return error;
    for (const box of added) {
      for (const t of wanted.get(box.bottles)?.tiers ?? []) newTiers.push({ box_id: box.id, min_boxes: t.from, box_price: t.price });
    }
  }
  if (newTiers.length) {
    const { error } = await db.from("product_box_tiers").insert(newTiers);
    if (error) return error;
  }
  return null;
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

/** Returns the customer's id, so the order screen can pick a customer it just added. */
export async function saveCustomer(formData: FormData): Promise<ActionResult<{ id: string }>> {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return auth;
  const parsed = customerSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const { id, salesperson_id, ...v } = parsed.data;
  // Owner and manager choose the salesperson; a salesperson's own new
  // customers are theirs (the database sets it and refuses anything else).
  const assign = auth.user.profile.role === "staff_sales" ? {} : { salesperson_id: salesperson_id ?? null };
  const row = { ...v, phone: v.phone ?? null, notes: v.notes ?? null, area: v.area ?? null, ...assign };
  const db = await createClient();
  const { data, error } = id
    ? await db.from("customers").update(row).eq("id", id).select("id").single()
    : await db.from("customers").insert(row).select("id").single();
  if (error) return fromDbError(error);

  revalidateAll();
  return success(id ? "Customer updated" : "Customer added", { id: data.id });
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
