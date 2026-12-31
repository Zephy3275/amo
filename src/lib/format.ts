import { formatDistanceToNowStrict } from "date-fns";
import type { Enums } from "@/lib/database.types";

export type Currency = Enums<"currency_code">;
export type ProductUnit = Enums<"product_unit">;

export const KH_TIME_ZONE = "Asia/Phnom_Penh";
const KH_OFFSET_MS = 7 * 60 * 60 * 1000; // Cambodia is UTC+7 all year

const khr = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const usd = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const litres = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export const CURRENCY_SYMBOL: Record<Currency, string> = { KHR: "៛", USD: "$" };

/** ៛ for KHR (no decimals), $ for USD (2 decimals). Never mix currencies. */
export function formatMoney(amount: number | null | undefined, currency: Currency | null | undefined): string {
  if (amount == null || currency == null) return "—";
  const value = Number(amount);
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  return currency === "KHR" ? `${sign}៛${khr.format(Math.round(abs))}` : `${sign}$${usd.format(abs)}`;
}

const usdUnit = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** A price per litre or unit: ៛ whole; $ with 2 to 4 decimals (converted fuel prices are finer than a cent). */
export function formatUnitPrice(amount: number | null | undefined, currency: Currency | null | undefined): string {
  if (amount == null || currency == null) return "—";
  return currency === "KHR" ? formatMoney(amount, "KHR") : `$${usdUnit.format(Number(amount))}`;
}

/**
 * A product's price in an order's currency, converted exactly like the
 * database does when it copies the price onto an order line (migration
 * 20261214090000): whole riel, or dollars to 6 decimals. null when a
 * conversion is needed but no exchange rate is set.
 */
export function priceIn(price: number, from: Currency, to: Currency, khrPerUsd: number | null): number | null {
  if (from === to) return price;
  if (!khrPerUsd) return null;
  return to === "KHR" ? Math.round(price * khrPerUsd) : Math.round((price / khrPerUsd) * 1e6) / 1e6;
}

/** "៛4,100 = $1" */
export function formatRate(khrPerUsd: number): string {
  return `៛${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(khrPerUsd)} = $1`;
}

/** Short money for chart axes: ៛27.3M, $1.2K. */
export function formatMoneyCompact(amount: number, currency: Currency): string {
  return `${CURRENCY_SYMBOL[currency]}${compact.format(amount)}`;
}

/** Litres with thousands separators and at most one decimal. */
export function formatLitres(qty: number | null | undefined, withUnit = true): string {
  if (qty == null) return "—";
  const text = litres.format(Number(qty));
  return withUnit ? `${text} L` : text;
}

/** Quantity in the product's unit: "12,500 L" or "24 units". */
export function formatQty(qty: number | null | undefined, unit: ProductUnit | null | undefined): string {
  if (qty == null) return "—";
  if (unit === "unit") {
    const n = Number(qty);
    return `${whole.format(n)} ${Math.abs(n) === 1 ? "unit" : "units"}`;
  }
  return formatLitres(qty);
}

/** A line's quantity: "3 boxes of 24 (72 units)", "48 units", "1,000 L". */
export function formatLineQty(qty: number, unit: ProductUnit | null | undefined, packSize = 1): string {
  if (packSize > 1) return `${whole.format(qty)} ${qty === 1 ? "box" : "boxes"} of ${packSize} (${formatQty(qty * packSize, "unit")})`;
  return formatQty(qty, unit);
}

/** What was sold, litres and units apart (never added): ["10,000 L", "48 units"], ["48 units"], ["0 units"]. */
export function soldParts(litres: number, units: number): string[] {
  return [litres ? formatLitres(litres) : null, units || !litres ? formatQty(units, "unit") : null].filter((s): s is string => s !== null);
}

/** The same on one line: "10,000 L · 48 units". */
export function formatSold(litres: number, units: number): string {
  return soldParts(litres, units).join(" · ");
}

const boxes = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

/** Boxes for sales pay, parts of a box included: "12.5", "0.958" (23 bottles). */
export function formatBoxCount(n: number): string {
  return boxes.format(n);
}

/** "12.5 boxes", "1 box", "0.333 boxes". */
export function formatBoxes(n: number): string {
  return `${formatBoxCount(n)} ${n === 1 ? "box" : "boxes"}`;
}

export function formatNumber(n: number | null | undefined): string {
  return n == null ? "—" : whole.format(Number(n));
}

export function formatCompact(n: number): string {
  return compact.format(n);
}

export function formatPercent(fraction: number): string {
  if (!Number.isFinite(fraction)) return "0%";
  return `${Math.round(fraction * 100)}%`;
}

const dateFmt = new Intl.DateTimeFormat("en-US", { timeZone: KH_TIME_ZONE, month: "short", day: "numeric", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: KH_TIME_ZONE, month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});
const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: KH_TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
const longDateFmt = new Intl.DateTimeFormat("en-US", { timeZone: KH_TIME_ZONE, weekday: "long", month: "long", day: "numeric", year: "numeric" });
const dayLabelFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

function toDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  // A bare YYYY-MM-DD is a calendar date: anchor it at Cambodian noon so
  // formatting never shifts it to the previous or next day.
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00+07:00`) : new Date(value);
}

export function formatDate(value: string | Date | null | undefined): string {
  return value ? dateFmt.format(toDate(value)) : "—";
}

export function formatDateTime(value: string | Date | null | undefined): string {
  return value ? dateTimeFmt.format(toDate(value)) : "—";
}

export function formatTime(value: string | Date | null | undefined): string {
  return value ? timeFmt.format(toDate(value)) : "—";
}

export function formatLongDate(value: string | Date = new Date()): string {
  return longDateFmt.format(toDate(value));
}

export function formatRelative(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return formatDistanceToNowStrict(toDate(value), { addSuffix: true });
}

/** "Dec 12" label for a YYYY-MM-DD key (used on chart axes). */
export function formatDayLabel(isoDate: string): string {
  return dayLabelFmt.format(new Date(`${isoDate}T00:00:00Z`));
}

/** Cambodian calendar date (YYYY-MM-DD) `daysAgo` days before today. */
export function khDate(daysAgo = 0, now = new Date()): string {
  const kh = new Date(now.getTime() + KH_OFFSET_MS);
  return new Date(Date.UTC(kh.getUTCFullYear(), kh.getUTCMonth(), kh.getUTCDate() - daysAgo)).toISOString().slice(0, 10);
}

/** The Cambodian month now, as "2027-01". */
export function khMonth(now = new Date()): string {
  return khDate(0, now).slice(0, 7);
}

/** "2027-01" and -1: "2026-12". */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

const monthFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });

/** "2027-01" (or a date in it): "January 2027". */
export function formatMonth(month: string): string {
  return monthFmt.format(new Date(`${month.slice(0, 7)}-01T00:00:00Z`));
}

/** ISO timestamp of Cambodian midnight `daysAgo` days ago (for created_at >= filters). */
export function khDayStartISO(daysAgo = 0, now = new Date()): string {
  return new Date(`${khDate(daysAgo, now)}T00:00:00+07:00`).toISOString();
}

/** Cambodian calendar date (YYYY-MM-DD) of a timestamp. */
export function khDateOf(value: string | Date): string {
  const d = toDate(value);
  return new Date(d.getTime() + KH_OFFSET_MS).toISOString().slice(0, 10);
}

export const PAYMENT_METHOD_LABELS: Record<Enums<"payment_method">, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  khqr: "KHQR",
  cheque: "Cheque",
  other: "Other",
};

export const FACILITY_TYPE_LABELS: Record<string, string> = {
  storage: "Storage Terminal",
  blending: "Blending Plant",
  refinery: "Refinery",
  depot: "Depot",
};

export const CUSTOMER_TYPE_LABELS: Record<string, string> = {
  station: "Fuel station",
  company: "Company",
  reseller: "Reseller",
  retail: "Retail",
};
