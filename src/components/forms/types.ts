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

/** The signed-in person on the customer forms (loadMe() in lib/options.ts). */
export type Me = {
  id: string;
  /** An owner or manager, who may give a customer to anyone. */
  boss: boolean;
  /** A manager who doesn't see the owner's own customers, and can't decide about them (app_settings.managers_see_owner_customers is off). */
  ownersApart: boolean;
};

export type CustomerRow = {
  id: string;
  /** The phone number when no name was given (isNameless() in lib/phone.ts). */
  name: string;
  phone: string | null;
  phone2: string | null;
  type: string;
  termsDays: number;
  notes: string | null;
  active: boolean;
  area: string | null;
  address: string | null;
  /** A Google Maps link. */
  mapUrl: string | null;
  /** The picture of the shop: its place in the file storage (lib/photos.ts). undefined: no photos here (not switched on, or the walk-in customer). */
  photo: string | null | undefined;
  /** Whose customer it is. */
  salespersonId: string | null;
  /** Who else looks after it. */
  sharedWith: string[];
  /** The walk-in customer: everyone sells to it, and it is listed first. */
  forEveryone: boolean;
};

/** A price the owner typed on an earlier order for a customer: the latest one per product and box size. */
export type OwnPrice = {
  productId: string;
  packSize: number;
  price: number;
  currency: Currency;
  /** When that order was made. */
  at: string;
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
