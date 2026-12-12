import { z } from "zod";
import { id, optionalDate, optionalId, optionalText, positiveNumber } from "./common";

// One form for all four movement types. `tank_id` is the tank the movement
// is about (destination for IN / gain, source for OUT / loss / TRANSFER);
// `to_tank_id` is the TRANSFER destination. Packaged products use facility_id.
export const movementSchema = z
  .object({
    type: z.enum(["IN", "OUT", "TRANSFER", "ADJUSTMENT"], { error: "Choose a movement type" }),
    direction: z.enum(["gain", "loss"]).optional(),
    product_id: id,
    tank_id: optionalId,
    to_tank_id: optionalId,
    facility_id: optionalId,
    qty: positiveNumber("Quantity"),
    reason: optionalText(300),
  })
  .superRefine((v, ctx) => {
    if (v.type === "ADJUSTMENT" && !v.direction) {
      ctx.addIssue({ code: "custom", path: ["direction"], message: "Choose gain or loss" });
    }
    if (v.type === "ADJUSTMENT" && (!v.reason || v.reason.length < 3)) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Adjustments need a reason (e.g. dip reading)" });
    }
    if (v.type === "TRANSFER" && (!v.tank_id || !v.to_tank_id)) {
      ctx.addIssue({ code: "custom", path: ["to_tank_id"], message: "Choose both tanks" });
    }
  });

export const batchSchema = z.object({
  facility_id: id,
  product_id: id,
  output_tank_id: optionalId,
  target_qty: positiveNumber("Target quantity"),
  scheduled_for: optionalDate,
});

export const completeBatchSchema = z.object({
  batch_id: id,
  actual_qty: positiveNumber("Actual quantity"),
});

export type MovementInput = z.infer<typeof movementSchema>;
export type BatchInput = z.infer<typeof batchSchema>;
