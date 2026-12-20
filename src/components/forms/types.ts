import type { Currency, ProductUnit } from "@/lib/format";

// Plain, serializable option lists passed from Server Components to forms.

export type FacilityOption = { id: string; code: string; name: string };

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

export type CustomerOption = { id: string; name: string };

/** Stock of one product at one facility (litres or units), from the product_stock view. */
export type StockOption = { productId: string; facilityId: string; qty: number };

export type OpenOrderOption = {
  id: string;
  code: string;
  customerName: string;
  currency: Currency;
  balance: number;
};
