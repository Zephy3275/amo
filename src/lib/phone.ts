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

/** Nothing but digits and the signs people write between them. */
export const looksLikePhone = (text: string) => /^[\d\s+()./-]+$/.test(text) && /\d/.test(text);

/**
 * Whether typed text finds one of these numbers: from the start of it ("012",
 * also when it is saved as +855 12 ...), or 3 digits or more anywhere in it
 * ("678"). Text with letters counts only when a whole number is in it.
 */
export function phoneMatches(typed: string, ...phones: (string | null | undefined)[]): boolean {
  const digits = typed.replace(/\D/g, "");
  if (digits.length < 3 || !(looksLikePhone(typed) || isWholePhone(typed))) return false;
  const key = phoneKey(typed);
  return phones.some((phone) => {
    const whole = phoneKey(phone);
    return whole !== "" && ((key !== "" && whole.startsWith(key)) || (key.length >= 3 && whole.includes(key)) || whole.includes(digits));
  });
}

/** "tel:" link for the first number in the field ("012 345 678 / 098 765 432"); null without digits. */
export function telHref(phone: string | null | undefined): string | null {
  const first = (phone ?? "").split(/[/,;]/).find((p) => /\d/.test(p));
  return first ? `tel:${first.replace(/[^\d+]/g, "")}` : null;
}

/**
 * A customer without a name is listed under the phone number: the database
 * fills it in (migration 20261231100000), and the number then isn't shown twice.
 */
export const isNameless = (c: { name: string | null; phone: string | null }) => c.phone !== null && c.name === c.phone;
