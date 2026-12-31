import type { DB } from "@/lib/db/server";
import type { Database, Enums } from "@/lib/database.types";
import type { Currency } from "@/lib/format";
import { phoneKey, phoneMatches } from "@/lib/phone";

// Read helpers shared by admin and staff screens. They always go through
// the signed-in user's client, so RLS decides what comes back.

export type TankLevel = {
  id: string;
  code: string;
  name: string;
  facilityId: string;
  facilityCode: string;
  facilityName: string;
  productId: string | null;
  productName: string | null;
  productNameKm: string | null;
  capacity: number;
  lowLevel: number;
  active: boolean;
  volume: number;
  utilization: number;
  low: boolean;
};

export async function fetchTankLevels(db: DB, opts: { facilityId?: string | null } = {}): Promise<TankLevel[]> {
  let q = db.from("tank_levels").select("*").order("code");
  if (opts.facilityId) q = q.eq("facility_id", opts.facilityId);
  const { data, error } = await q;
  if (error) throw new Error(`tank_levels: ${error.message}`);
  return (data ?? []).map((t) => {
    const capacity = Number(t.capacity_l ?? 0);
    const volume = Number(t.volume_l ?? 0);
    const lowLevel = Number(t.low_level_l ?? 0);
    return {
      id: t.tank_id ?? "",
      code: t.code ?? "",
      name: t.name ?? "",
      facilityId: t.facility_id ?? "",
      facilityCode: t.facility_code ?? "",
      facilityName: t.facility_name ?? "",
      productId: t.product_id,
      productName: t.product_name_en,
      productNameKm: t.product_name_km,
      capacity,
      lowLevel,
      active: Boolean(t.active),
      volume,
      utilization: capacity > 0 ? volume / capacity : 0,
      low: volume <= lowLevel,
    };
  });
}

export type OrderBalance = {
  id: string;
  code: string;
  status: Enums<"order_status">;
  currency: Currency;
  customerId: string;
  customerName: string | null;
  customerPhone: string | null;
  facilityId: string;
  facilityCode: string | null;
  facilityName: string | null;
  createdBy: string | null;
  createdAt: string;
  confirmedAt: string | null;
  dueDate: string | null;
  notes: string | null;
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  balance: number;
  lastPaidAt: string | null;
  litres: number;
  units: number;
  paymentStatus: "unpaid" | "partial" | "paid" | "overdue" | null;
  daysOverdue: number;
  /** Riel per dollar in force when the order was created (null: none set yet). */
  khrPerUsd: number | null;
};

type OrderBalanceRow = Database["public"]["Views"]["order_balances"]["Row"];

export function toOrderBalance(r: OrderBalanceRow): OrderBalance {
  return {
    id: r.order_id ?? "",
    code: r.code ?? "",
    status: r.status ?? "draft",
    currency: r.currency ?? "USD",
    customerId: r.customer_id ?? "",
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    facilityId: r.facility_id ?? "",
    facilityCode: r.facility_code,
    facilityName: r.facility_name,
    createdBy: r.created_by,
    createdAt: r.created_at ?? "",
    confirmedAt: r.confirmed_at,
    dueDate: r.due_date,
    notes: r.notes,
    subtotal: Number(r.subtotal ?? 0),
    discount: Number(r.discount ?? 0),
    total: Number(r.total ?? 0),
    paid: Number(r.paid ?? 0),
    balance: Number(r.balance ?? 0),
    lastPaidAt: r.last_paid_at,
    litres: Number(r.litres ?? 0),
    units: Number(r.units ?? 0),
    paymentStatus: (r.payment_status as OrderBalance["paymentStatus"]) ?? null,
    daysOverdue: Number(r.days_overdue ?? 0),
    khrPerUsd: r.khr_per_usd == null ? null : Number(r.khr_per_usd),
  };
}

export const OPEN_STATUSES = ["unpaid", "partial", "overdue"] as const;

const PAGE = 1000; // the Data API returns at most 1000 rows per request

/** Every row of a query, page by page. The query needs a fixed order. Throws when a page can't be read. */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/** Make user text safe inside a PostgREST or() filter. */
export function searchTerm(q: unknown): string {
  return typeof q === "string" ? q.replace(/[,()*%\\:"']/g, " ").trim().slice(0, 60) : "";
}

/**
 * The customers a typed phone number finds, for the searches on orders and
 * payments: null when the text isn't a phone number. The database looks for the
 * digits in this order, however they are written; phoneMatches() then decides.
 */
export async function customersByPhone(db: DB, typed: string): Promise<Set<string> | null> {
  const digits = phoneKey(typed) || typed.replace(/\D/g, "");
  if (digits.length < 2 || !phoneMatches(typed, typed)) return null;
  const like = `*${[...digits].join("*")}*`;
  const { data, error } = await db.from("customers").select("id, phone, phone2").or(`phone.ilike.${like},phone2.ilike.${like}`).limit(1000);
  if (error) throw new Error(`customers: ${error.message}`);
  return new Set(data.filter((c) => phoneMatches(typed, c.phone, c.phone2)).map((c) => c.id));
}

/** The second phone number of every customer who has one, for lists of orders: order_balances brings only the first. */
export async function fetchSecondPhones(db: DB): Promise<Map<string, string>> {
  const rows = await fetchAll((from, to) => db.from("customers").select("id, phone2").not("phone2", "is", null).order("id").range(from, to));
  return new Map(rows.flatMap((c) => (c.phone2 ? [[c.id, c.phone2] as const] : [])));
}

export function param(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

/** Stock per product, summed across facilities (or for one facility). */
export async function fetchProductStock(db: DB, opts: { facilityId?: string | null } = {}) {
  let q = db.from("product_stock").select("product_id, facility_id, qty");
  if (opts.facilityId) q = q.eq("facility_id", opts.facilityId);
  const { data, error } = await q;
  if (error) throw new Error(`product_stock: ${error.message}`);
  const total = new Map<string, number>();
  const byFacility = new Map<string, { facilityId: string; qty: number }[]>();
  for (const r of data ?? []) {
    if (!r.product_id) continue;
    const qty = Number(r.qty ?? 0);
    total.set(r.product_id, (total.get(r.product_id) ?? 0) + qty);
    const list = byFacility.get(r.product_id) ?? [];
    list.push({ facilityId: r.facility_id ?? "", qty });
    byFacility.set(r.product_id, list);
  }
  return { total, byFacility };
}
