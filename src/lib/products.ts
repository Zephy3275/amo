import type { BoxOption, ProductOption, StockOption, TankOption } from "@/components/forms/types";

/** Fuels, by the catalogue's free-text category; everything else counts as a lubricant. */
export function isFuel(category: string): boolean {
  return /diesel|petrol|gasoline|fuel|kerosene|jet|lpg/i.test(category);
}

/** The product's Khmer name on Khmer screens when it has one, otherwise the English name. */
export function productName(p: { nameEn: string; nameKm: string | null }, locale: string): string {
  return locale === "km" && p.nameKm ? p.nameKm : p.nameEn;
}

/**
 * The price of one box when `count` boxes are bought at once, in the product's
 * currency: the highest step reached, else the box price; null when there is
 * neither. The database works it out the same way (migration 20261228160000).
 */
export function boxPriceFor(box: BoxOption, count: number): number | null {
  return box.tiers.filter((t) => t.from <= count).at(-1)?.price ?? box.price;
}

/** The biggest box a product is sold in: where a new line starts when there are no single pieces. */
export function biggestBox(boxes: BoxOption[]): BoxOption | undefined {
  return boxes.reduce<BoxOption | undefined>((big, b) => (big && big.bottles >= b.bottles ? big : b), undefined);
}

/**
 * What one order line or movement can take at a facility: the litres in the
 * fullest tank dedicated to the product (the one the server picks), or the
 * packaged units there. null before a facility is chosen.
 */
export function availableAt(
  product: Pick<ProductOption, "id" | "unit">,
  facilityId: string | null | undefined,
  tanks: TankOption[],
  stock: StockOption[],
): number | null {
  if (!facilityId) return null;
  if (product.unit === "L") {
    const own = tanks.filter((t) => t.active && t.facilityId === facilityId && t.productId === product.id);
    return own.length ? Math.max(...own.map((t) => t.volume)) : 0;
  }
  return stock.find((s) => s.productId === product.id && s.facilityId === facilityId)?.qty ?? 0;
}
