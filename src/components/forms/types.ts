import type { Currency, ProductUnit } from "@/lib/format";

// Plain, serializable option lists passed from Server Components to forms.

export type FacilityOption = { id: string; code: string; name: string };

export type ProductOption = {
  id: string;
  sku: string;
  nameEn: string;
  nameKm: string | null;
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

export type OpenOrderOption = {
  id: string;
  code: string;
  customerName: string;
  currency: Currency;
  balance: number;
};
