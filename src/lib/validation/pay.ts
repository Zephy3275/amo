import { z } from "zod";
import { id, nonNegativeNumber, optionalId } from "./common";

/** The first day of a month: "2027-01-01". */
const month = z.string({ error: "Choose a month" }).regex(/^\d{4}-(0[1-9]|1[0-2])-01$/, "Choose a month");

/** An amount that may be left empty (null). More than 2 decimals would be rounded without a word, so they are refused. */
const optionalAmount = (max: number, tooMuch: string) =>
  z.preprocess(
    (v) => (typeof v !== "string" || v.trim() === "" ? null : Number(v.replace(/,/g, ""))),
    z
      .number({ error: "Must be a number" })
      .min(0, "Cannot be negative")
      .max(max, tooMuch)
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "At most 2 decimals")
      .nullable(),
  );

/**
 * A rate from a month on. Without a person it is everyone's usual rate, and
 * needs every number except the step: a limit and what each box after it pays,
 * both or neither.
 */
export const payRateSchema = z
  .object({
    salesperson_id: optionalId,
    from_month: month,
    usd_per_box: optionalAmount(1000, "At most $1,000 per box"),
    first_boxes: z.preprocess(
      (v) => (typeof v !== "string" || v.trim() === "" ? null : Number(v.replace(/,/g, ""))),
      z.number({ error: "Whole boxes only" }).int("Whole boxes only").min(1, "At least 1 box").max(1_000_000, "That is too many").nullable(),
    ),
    usd_after: optionalAmount(1000, "At most $1,000 per box"),
    own_percent: optionalAmount(100, "At most 100%"),
    shared_percent: optionalAmount(100, "At most 100%"),
  })
  .superRefine((v, ctx) => {
    if ((v.first_boxes === null) !== (v.usd_after === null)) {
      ctx.addIssue({ code: "custom", path: [v.first_boxes === null ? "first_boxes" : "usd_after"], message: "Fill in both, or leave both empty" });
    }
    if (v.salesperson_id) return; // empty on someone's own rate: the usual one
    for (const field of ["usd_per_box", "own_percent", "shared_percent"] as const) {
      if (v[field] === null) ctx.addIssue({ code: "custom", path: [field], message: "Fill in a number (0 is fine)" });
    }
  });

/** What the owner saw on the screen when she marked a month as paid: the database refuses if it is no longer right. */
export const markPaidSchema = z.object({
  salesperson_id: id,
  month,
  pay_usd: nonNegativeNumber("Amount"),
  pay_khr: nonNegativeNumber("Amount"),
});
