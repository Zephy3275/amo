"use server";

import { z } from "zod";
import { authorize } from "@/lib/auth";
import { type ActionResult, failure, fromDbError, fromZodError, success } from "@/lib/action-result";
import { createClient } from "@/lib/db/server";
import { explainStockError, tankPicker } from "@/lib/tanks";
import { formToObject } from "@/lib/validation/common";
import { batchSchema, completeBatchSchema, movementSchema } from "@/lib/validation/stock";
import { revalidateAll } from "./revalidate";

/**
 * IN / OUT / TRANSFER / ADJUSTMENT. Level checks happen in the database.
 * A bulk product sent with facilities instead of tanks (tanks hidden,
 * FEATURES.tanks) gets the facility's tank for it (lib/tanks.ts).
 */
export async function recordMovement(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_ops");
  if (!auth.ok) return auth;
  const parsed = movementSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  let from: string | undefined;
  let to: string | undefined;
  switch (v.type) {
    case "IN":
      to = v.tank_id;
      break;
    case "OUT":
      from = v.tank_id;
      break;
    case "TRANSFER":
      from = v.tank_id;
      to = v.to_tank_id;
      break;
    case "ADJUSTMENT":
      if (v.direction === "gain") to = v.tank_id;
      else from = v.tank_id;
      break;
  }

  const db = await createClient();
  const picker = tankPicker(db);
  if (!from && !to && v.facility_id) {
    const { data: product } = await db.from("products").select("id, name_en, unit").eq("id", v.product_id).maybeSingle();
    if (product?.unit === "L") {
      const pick = (facilityId: string, direction: "out" | "in") =>
        picker.pick({ facilityId, productId: product.id, productName: product.name_en, direction });
      const out = v.type === "OUT" || v.type === "TRANSFER" || (v.type === "ADJUSTMENT" && v.direction === "loss");
      const first = await pick(v.facility_id, out ? "out" : "in");
      if (!first.ok) return failure(first.error);
      if (out) from = first.tankId;
      else to = first.tankId;
      if (v.type === "TRANSFER" && v.to_facility_id) {
        const dest = await pick(v.to_facility_id, "in");
        if (!dest.ok) return failure(dest.error);
        to = dest.tankId;
      }
    }
  }

  const { error } = await db.rpc("record_movement", {
    p_type: v.type,
    p_product_id: v.product_id,
    p_qty: v.qty,
    p_from_tank_id: from,
    p_to_tank_id: to,
    // only packaged (untanked) stock needs an explicit facility
    p_facility_id: from || to ? undefined : v.facility_id,
    p_reason: v.reason,
  });
  if (error) return fromDbError({ ...error, message: explainStockError(error.message, await picker.seen()) });

  revalidateAll();
  return success("Movement recorded");
}

export async function createBatch(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_ops");
  if (!auth.ok) return auth;
  const parsed = batchSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  const db = await createClient();
  const { error } = await db.rpc("create_batch", {
    p_facility_id: v.facility_id,
    p_product_id: v.product_id,
    p_target_qty: v.target_qty,
    p_output_tank_id: v.output_tank_id,
    p_scheduled_for: v.scheduled_for,
    p_supervisor_id: auth.user.id,
  });
  if (error) return fromDbError(error);

  revalidateAll();
  return success("Batch scheduled");
}

const batchId = z.uuid();

export async function startBatch(id: string): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_ops");
  if (!auth.ok) return auth;
  if (!batchId.safeParse(id).success) return failure("Invalid batch");
  const db = await createClient();
  const { error } = await db.rpc("start_batch", { p_batch_id: id });
  if (error) return fromDbError(error);
  revalidateAll();
  return success("Batch started");
}

export async function completeBatch(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_ops");
  if (!auth.ok) return auth;
  const parsed = completeBatchSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const db = await createClient();
  const { error } = await db.rpc("complete_batch", {
    p_batch_id: parsed.data.batch_id,
    p_actual_qty: parsed.data.actual_qty,
  });
  if (error) return fromDbError(error);

  revalidateAll();
  return success("Batch completed. Output added to the tank.");
}

export async function cancelBatch(id: string): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_ops");
  if (!auth.ok) return auth;
  if (!batchId.safeParse(id).success) return failure("Invalid batch");
  const db = await createClient();
  const { error } = await db.rpc("cancel_batch", { p_batch_id: id });
  if (error) return fromDbError(error);
  revalidateAll();
  return success("Batch cancelled");
}
