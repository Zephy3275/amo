import { z } from "zod";
import {
  checkbox,
  currency,
  id,
  nonNegativeNumber,
  optionalId,
  optionalNonNegativeNumber,
  optionalText,
  positiveNumber,
  requiredText,
} from "./common";

const code = (label: string) =>
  requiredText(label, 20)
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9-]+$/, `${label}: letters, numbers and dashes only`));

export const facilitySchema = z.object({
  id: optionalId,
  code: code("Code"),
  name: requiredText("Name", 120),
  type: z.enum(["storage", "blending", "refinery", "depot"], { error: "Choose a type" }),
  location: optionalText(120),
  active: checkbox,
});

export const productSchema = z.object({
  id: optionalId,
  sku: code("SKU"),
  name_en: requiredText("English name", 160),
  name_km: optionalText(160),
  category: requiredText("Category", 60),
  unit: z.enum(["L", "unit"], { error: "Choose a unit" }),
  sell_price: nonNegativeNumber("Selling price"),
  currency,
  low_stock_at: nonNegativeNumber("Low-stock threshold"),
  active: checkbox,
  // Owner only. Ignored (and unreadable) for everyone else.
  cost_price: optionalNonNegativeNumber("Cost price"),
});

export const tankSchema = z
  .object({
    id: optionalId,
    code: code("Code"),
    name: requiredText("Name", 120),
    facility_id: id,
    product_id: optionalId,
    capacity_l: positiveNumber("Capacity"),
    low_level_l: nonNegativeNumber("Low level"),
    active: checkbox,
  })
  .refine((v) => v.low_level_l <= v.capacity_l, {
    path: ["low_level_l"],
    message: "Low level cannot be more than the capacity",
  });

export const customerSchema = z.object({
  id: optionalId,
  name: requiredText("Name", 160),
  phone: optionalText(40),
  type: z.enum(["station", "company", "reseller", "retail"], { error: "Choose a type" }),
  terms_days: z.preprocess(
    (v) => (v === "" || v == null ? 0 : Number(v)),
    z.number().int("Whole days only").min(0, "Cannot be negative").max(365, "At most 365 days"),
  ),
  notes: optionalText(500),
  active: checkbox,
});

export type FacilityInput = z.infer<typeof facilitySchema>;
export type ProductInput = z.infer<typeof productSchema>;
export type TankInput = z.infer<typeof tankSchema>;
export type CustomerInput = z.infer<typeof customerSchema>;

// Riel per US dollar. The database also refuses anything outside 1,000-10,000.
export const exchangeRateSchema = z.object({
  khr_per_usd: positiveNumber("Rate").refine((n) => n >= 1000 && n <= 10000, {
    message: "Riel per dollar is usually about 4,000: check the number",
  }),
  note: optionalText(200),
});
