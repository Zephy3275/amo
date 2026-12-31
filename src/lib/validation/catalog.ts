import { z } from "zod";
import { linkIn, MAP_LINK } from "@/lib/maps";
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

/** One box size with its lower prices: { bottles: 24, price: 100, tiers: [{ from: 21, price: 96 }] }. */
const boxSchema = z.object({
  bottles: z.number({ error: "Bottles per box must be a number" }).int("Whole bottles only").min(2, "A box holds at least 2").max(1000),
  price: z.number({ error: "The box price must be a number" }).finite().min(0, "The box price cannot be negative").nullable(),
  tiers: z
    .array(
      z.object({
        from: z
          .number({ error: "Say from how many boxes the lower price counts" })
          .int("Whole boxes only")
          .min(2, "A lower price starts at 2 boxes or more")
          .max(100000),
        price: z.number({ error: "Fill in every lower price" }).finite().positive("A lower price must be more than 0"),
      }),
    )
    .max(10, "At most 10 lower prices per box size")
    .refine((tiers) => new Set(tiers.map((t) => t.from)).size === tiers.length, "Each number of boxes only once")
    .default([]),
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
  /** Owner only: pieces that make one box for sales pay. Empty (null): worked out from its boxes; 0: never counts. Not sent: left as it is. */
  pay_box_pieces: z.preprocess(
    (v) => (v === undefined ? undefined : String(v).trim() === "" ? null : Number(String(v).replace(/,/g, ""))),
    z.number({ error: "Whole pieces only" }).int("Whole pieces only").min(0, "Cannot be negative").max(1000, "At most 1,000 pieces").nullable().optional(),
  ),
  /** Litres in one piece (a 0.8 L bottle, a 200 L barrel), for reports. */
  pack_litres: z.preprocess(
    (v) => (v === "" || v == null ? undefined : Number(String(v).replace(/,/g, ""))),
    z.number().finite("Litres must be a number").positive("Litres must be greater than zero").max(100000).optional(),
  ),
  /** "Price changes often": an owner or manager may set the price on each order (e.g. barrels). */
  price_varies: checkbox,
  /** No price for a single piece: sold in its boxes only (one piece can still be a free sample). */
  boxes_only: checkbox,
  /** Box sizes with their lower prices, sent by the form as JSON (see boxSchema). */
  boxes: z.preprocess(
    (v) => {
      if (typeof v !== "string" || v.trim() === "") return [];
      try {
        return JSON.parse(v);
      } catch {
        return null;
      }
    },
    z
      .array(boxSchema, { error: "Check the box sizes" })
      .max(10, "At most 10 box sizes")
      .refine((boxes) => new Set(boxes.map((b) => b.bottles)).size === boxes.length, "Each box size only once"),
  ),
}).superRefine((v, ctx) => {
  // Boxes only: without a box, or with a box that has no price, it could not be sold.
  if (!v.boxes_only) return;
  const problem =
    v.unit !== "unit"
      ? "Only products sold by the piece can be sold in boxes only"
      : v.boxes.length === 0
        ? "Sold in boxes only: add at least one box size"
        : v.boxes.some((b) => !b.price)
          ? "Sold in boxes only: every box size needs a price"
          : null;
  if (problem) ctx.addIssue({ code: "custom", path: ["boxes"], message: problem });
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
  /** Optional since Phase 8d: the phone number stands in for it (the database fills it in). */
  name: optionalText(160),
  phone: optionalText(40),
  phone2: optionalText(40),
  type: z.enum(["station", "company", "reseller", "retail"], { error: "Choose a type" }),
  terms_days: z.preprocess(
    (v) => (v === "" || v == null ? 0 : Number(v)),
    z.number().int("Whole days only").min(0, "Cannot be negative").max(365, "At most 365 days"),
  ),
  notes: optionalText(500),
  active: checkbox,
  /** Sales area, e.g. a district or market. */
  area: optionalText(120),
  address: optionalText(300),
  /** A Google Maps link, also when pasted together with other text. */
  map_url: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? linkIn(v) : undefined),
    z.string().max(500, "That link is too long").regex(MAP_LINK, "Paste a link from Google Maps (Share, then Copy link)").optional(),
  ),
  /** Whose customer it is: a person, or "everyone" (walk-in). Only an owner or manager chooses; a salesperson's new customers are theirs. */
  salesperson_id: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.union([z.literal("everyone"), z.uuid()], { error: "Choose a salesperson" }).optional()),
  /** Who else looks after it. */
  shared_with: z.array(z.uuid()).max(50).default([]),
}).refine((v) => v.name || v.phone || v.phone2, { path: ["phone"], message: "Fill in a phone number or a name" });

/** The picture of a customer's shop. The browser makes it small first (lib/shrink-photo.ts). */
export const customerPhotoSchema = z.object({
  id,
  photo: z.file({ error: "Choose a photo" }).min(1, "Choose a photo").max(1_000_000, "That photo is too large"),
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
