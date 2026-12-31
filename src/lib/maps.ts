// Customer addresses and Google Maps. Plain links, so no API and no key:
// https://developers.google.com/maps/documentation/urls/get-started

const G = "google\\.(com(\\.[a-z]{2})?|co\\.[a-z]{2}|[a-z]{2})"; // google.com, google.com.kh, google.co.th, google.fr
/**
 * A Google Maps link, as the phone app and the website make them. The database
 * has the same rule (customers.map_url, migration 20261228180000): people tap
 * these links, so nothing else may be saved.
 */
export const MAP_LINK = new RegExp(`^https://(maps\\.app\\.goo\\.gl/|goo\\.gl/maps/|maps\\.${G}([/?]|$)|(www\\.)?${G}/maps([/?]|$))\\S*$`, "i");

/** The link in pasted text: phones often copy the shop's name along with it. */
export function linkIn(text: string): string {
  const link = text.match(/https?:\/\/\S+/i)?.[0];
  return link ? link.replace(/^http:/i, "https:") : text.trim();
}

const search = (query: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;

/** A link to one spot, for "Use my location". */
export const pointLink = (latitude: number, longitude: number) => search(`${latitude.toFixed(6)},${longitude.toFixed(6)}`);

/** Where a tap on a customer's address goes: the saved link, else a search for the address. null: neither is known. */
export function mapHref({ address, mapUrl }: { address: string | null; mapUrl: string | null }): string | null {
  return mapUrl ?? (address?.trim() ? search(address.trim()) : null);
}
