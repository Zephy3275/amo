import type { Tables } from "@/lib/database.types";
import type { DB } from "@/lib/db/server";
import { type Currency, formatMoney, formatNumber } from "@/lib/format";

// Sales pay (Phase 8c, in two steps since 8d), the owner's alone. The database
// works every number out (sales_pay(), migration 20261231180000) and answers
// nobody else; this only reads it and gives it the shape the page shows.

type PerCurrency = Record<Currency, number>;

/** Dollars for a box, and the step: after the first boxes of a month each box pays another amount. No step (both null): every box pays the same. */
type BoxRate = { usdPerBox: number; firstBoxes: number | null; usdAfter: number | null };

/** Boxes and sales in one month, from someone's own customers and their part of shared ones; the rate; what it comes to. */
export type PayNumbers = BoxRate & {
  ownBoxes: number;
  sharedBoxes: number;
  /** Own and shared together, parts of a box included: every bottle is paid. */
  boxes: number;
  own: PerCurrency;
  shared: PerCurrency;
  ownPercent: number;
  sharedPercent: number;
  pay: PerCurrency;
};

export type PayPerson = PayNumbers & {
  id: string;
  name: string;
  active: boolean;
  /** Orders they have a part in. */
  orders: number;
  /** The month as it was paid, when it is marked as paid. */
  paid: (PayNumbers & { id: string; at: string }) | null;
};

export type VoidedPay = { id: string; personId: string; pay: PerCurrency; paidAt: string; reason: string };

export type PayMonth = {
  /** Everyone who earns: active salespeople, and whoever sold something as one that month. */
  people: PayPerson[];
  /** The part of owners and managers, which is paid to nobody. */
  unpaid: PayPerson[];
  /** Products sold that don't count as boxes, because nobody has said how many pieces make one. */
  skipped: { id: string; name: string; pieces: number }[];
  voided: VoidedPay[];
};

type Numbers = Pick<
  Tables<"pay_statements">,
  | "own_boxes" | "shared_boxes" | "counted_boxes" | "own_usd" | "shared_usd" | "own_khr" | "shared_khr"
  | "usd_per_box" | "first_boxes" | "usd_after" | "own_percent" | "shared_percent" | "pay_usd" | "pay_khr"
>;

const toNumbers = (r: Numbers): PayNumbers => ({
  ownBoxes: Number(r.own_boxes),
  sharedBoxes: Number(r.shared_boxes),
  boxes: Number(r.counted_boxes ?? 0),
  own: { KHR: Number(r.own_khr), USD: Number(r.own_usd) },
  shared: { KHR: Number(r.shared_khr), USD: Number(r.shared_usd) },
  usdPerBox: Number(r.usd_per_box),
  firstBoxes: r.first_boxes,
  usdAfter: r.usd_after === null ? null : Number(r.usd_after),
  ownPercent: Number(r.own_percent),
  sharedPercent: Number(r.shared_percent),
  pay: { KHR: Number(r.pay_khr), USD: Number(r.pay_usd) },
});

/** One month ("2027-01") of sales pay. Throws when something can't be read: a missing number would look like zero. */
export async function fetchPayMonth(db: DB, month: string): Promise<PayMonth> {
  const first = `${month}-01`;
  const [sheet, statements, skipped] = await Promise.all([
    db.rpc("sales_pay", { p_month: first }),
    db.from("pay_statements").select("*").eq("month", first).order("paid_at"),
    db.rpc("sales_pay_skipped", { p_month: first }),
  ]);
  for (const [what, res] of Object.entries({ sales_pay: sheet, pay_statements: statements, sales_pay_skipped: skipped })) {
    if (res.error) throw new Error(`${what}: ${res.error.message}`);
  }

  const paid = new Map((statements.data ?? []).filter((s) => !s.voided_at).map((s) => [s.salesperson_id, s]));
  const people: PayPerson[] = [];
  const unpaid: PayPerson[] = [];
  for (const r of sheet.data ?? []) {
    const saved = r.earns ? paid.get(r.salesperson_id) : undefined;
    (r.earns ? people : unpaid).push({
      ...toNumbers(r),
      id: r.salesperson_id,
      name: r.full_name,
      active: r.active,
      orders: r.orders,
      paid: saved ? { ...toNumbers(saved), id: saved.id, at: saved.paid_at } : null,
    });
  }
  return {
    people,
    unpaid,
    skipped: (skipped.data ?? []).map((p) => ({ id: p.product_id, name: p.name_en, pieces: Number(p.pieces) })),
    voided: (statements.data ?? [])
      .filter((s) => s.voided_at)
      .map((s) => ({ id: s.id, personId: s.salesperson_id, pay: toNumbers(s).pay, paidAt: s.paid_at, reason: s.void_reason ?? "" })),
  };
}

export type PayOrder = {
  id: string;
  code: string;
  confirmedAt: string;
  customer: string;
  /** False: sold as an owner or manager, so it is paid to nobody. */
  earns: boolean;
  /** How many people share it; the boxes and the sales are one person's part. */
  people: number;
  boxes: number;
  sales: number;
  currency: Currency;
};

/** The orders behind one person's row. */
export async function fetchPayOrders(db: DB, month: string, personId: string): Promise<PayOrder[]> {
  const { data, error } = await db.rpc("sales_pay_orders", { p_month: `${month}-01`, p_salesperson_id: personId });
  if (error) throw new Error(`sales_pay_orders: ${error.message}`);
  return data.map((o) => ({
    id: o.order_id,
    code: o.code,
    confirmedAt: o.confirmed_at,
    customer: o.customer_name,
    earns: o.earns,
    people: o.people,
    boxes: Number(o.boxes),
    sales: Number(o.sales),
    currency: o.currency,
  }));
}

/** A rate as the owner typed it. personId null: everyone's usual rate. An empty number on someone's own: the usual one. */
export type PayRate = {
  personId: string | null;
  /** "2027-01": the first month it counts for. */
  from: string;
  usdPerBox: number | null;
  firstBoxes: number | null;
  usdAfter: number | null;
  ownPercent: number | null;
  sharedPercent: number | null;
};

/** Every rate, the latest month first and the newest first within a month. */
export async function fetchPayRates(db: DB): Promise<PayRate[]> {
  const { data, error } = await db
    .from("pay_rates")
    .select("salesperson_id, from_month, usd_per_box, first_boxes, usd_after, own_percent, shared_percent")
    .order("from_month", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throw new Error(`pay_rates: ${error.message}`);
  const number = (n: number | null) => (n === null ? null : Number(n));
  return data.map((r) => ({
    personId: r.salesperson_id,
    from: r.from_month.slice(0, 7),
    usdPerBox: number(r.usd_per_box),
    firstBoxes: r.first_boxes,
    usdAfter: number(r.usd_after),
    ownPercent: number(r.own_percent),
    sharedPercent: number(r.shared_percent),
  }));
}

/** The rate typed for a person (null: everyone's) that counts in a month: the latest one up to it, as in sales_pay(). */
export function rateIn(rates: PayRate[], personId: string | null, month: string): PayRate | null {
  return rates.find((r) => r.personId === personId && r.from <= month) ?? null;
}

/** Rates that start after a month, the first one first. */
export function ratesAfter(rates: PayRate[], personId: string | null, month: string): PayRate[] {
  const later = rates.filter((r) => r.personId === personId && r.from > month);
  return later.filter((r, i) => later.findIndex((x) => x.from === r.from) === i).reverse();
}

/** "$3.00 per box for the first 100, then $2.00" (or "$3.00 per box"), "1% of their own customers' sales", "0.5% of shared customers' sales"; what is 0 is left out, except when all is. */
export function rateParts(r: BoxRate & { ownPercent: number; sharedPercent: number }): string[] {
  const step = r.firstBoxes !== null && r.usdAfter !== null && r.usdAfter !== r.usdPerBox ? ` for the first ${formatNumber(r.firstBoxes)}, then ${formatMoney(r.usdAfter, "USD")}` : "";
  const parts = [
    r.usdPerBox || step || (!r.ownPercent && !r.sharedPercent) ? `${formatMoney(r.usdPerBox, "USD")} per box${step}` : null,
    ...(r.ownPercent === r.sharedPercent
      ? [r.ownPercent ? `${r.ownPercent}% of all their sales` : null]
      : [
          r.ownPercent ? `${r.ownPercent}% of their own customers' sales` : null,
          r.sharedPercent ? `${r.sharedPercent}% of shared customers' sales` : null,
        ]),
  ];
  return parts.filter((p): p is string => p !== null);
}

/** The dollars that come from the percentages. */
export const ofSales = (p: PayNumbers) => (p.own.USD * p.ownPercent + p.shared.USD * p.sharedPercent) / 100;

/**
 * How the dollars for the boxes add up: [{ boxes: 100, usd: 3, amount: 300 },
 * { boxes: 37.5, usd: 2, amount: 75 }]. One entry without a step, or when it
 * wasn't reached. The last amount is the rest of what the database worked out,
 * so the lines always add up to the cent.
 */
export function boxSteps(p: PayNumbers): { boxes: number; usd: number; amount: number }[] {
  const cents = (n: number) => Math.round(n * 100) / 100;
  const first = Math.min(p.boxes, p.firstBoxes ?? p.boxes);
  const after = p.boxes - first;
  const all = p.pay.USD - ofSales(p);
  const firstAmount = after ? first * p.usdPerBox : all;
  return [
    { boxes: first, usd: p.usdPerBox, amount: cents(firstAmount) },
    { boxes: after, usd: p.usdAfter ?? 0, amount: cents(all - firstAmount) },
  ].filter((s) => s.boxes > 0);
}
