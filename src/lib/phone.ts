/**
 * A phone number to compare by: digits only, without the country code or
 * leading zeros ("+855 12 345 678" = "012 345 678"). The database compares the
 * same way (phone_key(), migration 20261228180000).
 */
export function phoneKey(phone: string | null | undefined): string {
  return (phone ?? "").replace(/\D/g, "").replace(/^(00)?855/, "").replace(/^0+/, "");
}

/** Shorter numbers are still being typed. */
export const isWholePhone = (phone: string) => phoneKey(phone).length >= 6;

/** "tel:" link for the first number in the field ("012 345 678 / 098 765 432"); null without digits. */
export function telHref(phone: string | null | undefined): string | null {
  const first = (phone ?? "").split(/[/,;]/).find((p) => /\d/.test(p));
  return first ? `tel:${first.replace(/[^\d+]/g, "")}` : null;
}
