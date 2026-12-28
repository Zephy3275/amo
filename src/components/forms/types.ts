import type { Currency, ProductUnit } from "@/lib/format";

// Plain, serializable option lists passed from Server Components to forms.

export type FacilityOption = { id: string; code: string; name: string };

/** A box size a product is sold in. Prices in the product's currency. */
export type BoxOption = {
  bottles: number;
  /** null = its bottles at the bottle price. */
  price: number | null;
  /** Lower prices from a number of boxes, fewest first ("from 21 boxes: $96 each"). */
  tiers: { from: number; price: number }[];
};

export type ProductOption = {
  id: string;
  sku: string;
  nameEn: string;
  nameKm: string | null;
  /** Free text from the catalogue (Diesel, Petrol, Engine, Gear, ...); picks the placeholder picture. */
  category: string;
  unit: ProductUnit;
  currency: Currency;
  price: number;
  /** Litres in one piece (null: not given). */
  packLitres: number | null;
  /** "Price changes often": an owner or manager types the price on each order. */
  priceVaries: boolean;
  /** No price for a single piece: sold in its boxes only (one piece can still be a free sample). */
  boxesOnly: boolean;
  /** Active box sizes, smallest first. */
  boxes: BoxOption[];
};

export type TankOption = {
  id: string;
  code: string;
  name: string;
  facilityId: string;
  productId: string | null;
  volume: number;
  capacity: number;
  active: boolean;
};

/** Someone who can look after customers: an active owner, manager or salesperson. */
export type Salesperson = { id: string; name: string; role: "owner" | "manager" | "staff_sales" };

/** The signed-in person on the customer forms. `boss`: an owner or manager, who may give a customer to anyone. */
export type Me = { id: string; boss: boolean };

export type CustomerOption = {
  id: string;
  name: string;
  phone: string | null;
  type: string;
  area: string | null;
  /** Whose customer it is. */
  salespersonId: string | null;
  /** Who else looks after it. */
  sharedWith: string[];
  /** The walk-in customer: everyone sells to it, and it is listed first. */
  forEveryone: boolean;
};

/** Stock of one product at one facility (litres or units), from the product_stock view. */
export type StockOption = { productId: string; facilityId: string; qty: number };

export type OpenOrderOption = {
  id: string;
  code: string;
  customerName: string;
  currency: Currency;
  balance: number;
};
