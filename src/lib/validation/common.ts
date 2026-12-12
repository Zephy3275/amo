import { z } from "zod";

// Every Server Action parses its input with these schemas: never trust the
// browser. Form fields arrive as strings, so numbers are parsed here.

const toNumber = (v: unknown) => {
  if (v === "" || v === null || v === undefined) return undefined;
  if (typeof v === "string") return Number(v.replace(/,/g, "").trim());
  return v;
};

const toTrimmedOrUndefined = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  return t === "" ? undefined : t;
};

export const id = z.uuid({ error: "Choose a valid option" });

export const optionalId = z.preprocess((v) => (v === "" || v === "none" || v === null ? undefined : v), z.uuid().optional());

export const requiredText = (label: string, max = 200) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} is too long`);

export const optionalText = (max = 500) => z.preprocess(toTrimmedOrUndefined, z.string().max(max, "Too long").optional());

export const positiveNumber = (label: string) =>
  z.preprocess(
    toNumber,
    z.number({ error: `${label} is required` }).finite(`${label} must be a number`).positive(`${label} must be greater than zero`),
  );

export const nonNegativeNumber = (label: string) =>
  z.preprocess(
    toNumber,
    z.number({ error: `${label} is required` }).finite(`${label} must be a number`).min(0, `${label} cannot be negative`),
  );

export const optionalNonNegativeNumber = (label: string) =>
  z.preprocess(toNumber, z.number().finite(`${label} must be a number`).min(0, `${label} cannot be negative`).optional());

export const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());

export const currency = z.enum(["KHR", "USD"], { error: "Choose a currency" });

export const optionalDate = z.preprocess(
  toTrimmedOrUndefined,
  z.iso.date({ error: "Use a valid date" }).optional(),
);

/** Convert FormData into a plain object for schema parsing. */
export function formToObject(formData: FormData): Record<string, FormDataEntryValue> {
  const out: Record<string, FormDataEntryValue> = {};
  formData.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}
