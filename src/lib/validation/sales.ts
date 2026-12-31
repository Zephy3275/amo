import { z } from "zod";
import { currency, id, optionalId, optionalText, positiveNumber, requiredText } from "./common";

const parse = (v: string) => Number(v.replace(/,/g, "").trim());

// ----- New order form (react-hook-form): string inputs -> typed output -----
const qtyString = z
  .string()
  .trim()
  .min(1, "Enter a quantity")
  .refine((v) => Number.isFinite(parse(v)) && parse(v) > 0, "Must be greater than zero")
  .transform(parse);

export const orderFormSchema = z.object({
  customer_id: z.string().min(1, "Choose a customer"),
  // Asked only while stock is shown (FEATURES.stock); the form checks it then.
  // Otherwise the database fills it in (Phase 7b).
  facility_id: z.string(),
  currency,
  discount: z
    .string()
    .trim()
    .refine((v) => v === "" || (Number.isFinite(parse(v)) && parse(v) >= 0), "Cannot be negative")
    .transform((v) => (v === "" ? 0 : parse(v))),
  notes: z.string().max(500, "Too long"),
  lines: z
    .array(
      z.object({
        product_id: z.string().min(1, "Choose a product"),
        tank_id: z.string(),
        qty: qtyString,
        /** "1" = single pieces, "24" = boxes of 24 (the product's box sizes). */
        pack_size: z.string().transform((v) => Math.max(1, Number.parseInt(v || "1", 10) || 1)),
        is_sample: z.boolean(),
        /** Typed price per pack: the owner's own on any product, an owner's or manager's on a "price changes often" one. */
        price: z
          .string()
          .trim()
          .refine((v) => v === "" || (Number.isFinite(parse(v)) && parse(v) > 0), "Must be greater than zero")
          .transform((v) => (v === "" ? undefined : parse(v))),
        /** On the screen only: the price was filled in from her last order for this customer. */
        remembered: z.boolean(),
      }),
    )
    .min(1, "Add at least one line")
    .max(50, "At most 50 lines"),
});

export type OrderFormValues = z.input<typeof orderFormSchema>;

// ----- Server-side order schema (what the Server Action accepts) -----
export const orderSchema = z.object({
  customer_id: id,
  /** Missing: the database picks it (the staff member's facility, else the default). */
  facility_id: optionalId,
  currency,
  discount: z.number().finite().min(0).default(0),
  notes: optionalText(500),
  confirm: z.boolean().default(false),
  lines: z
    .array(
      z.object({
        product_id: id,
        tank_id: optionalId,
        qty: z.number().finite().positive("Quantity must be greater than zero"),
        pack_size: z.number().int().min(1).default(1),
        is_sample: z.boolean().default(false),
        price: z.number().finite().positive().optional(),
      }),
    )
    .min(1, "Add at least one line")
    .max(50),
});

export type OrderInput = z.input<typeof orderSchema>;

export const paymentSchema = z.object({
  order_id: id,
  amount: positiveNumber("Amount"),
  method: z.enum(["cash", "bank_transfer", "khqr", "cheque", "other"], { error: "Choose a method" }),
  reference: optionalText(80),
  // datetime-local value (owner/manager may back-date); interpreted as Cambodian time
  paid_at: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined),
    z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Use a valid date and time").optional(),
  ),
});

export const reasonSchema = z.object({
  id,
  reason: requiredText("Reason", 300).min(3, "Please give a short reason"),
});

export const orderIdSchema = z.object({ id });
