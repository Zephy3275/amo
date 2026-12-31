import { randomBytes } from "node:crypto";
import { type Bucket, getObject, putObject } from "@/lib/s3";

// SERVER ONLY. The picture of a customer's shop (Phase 8d): one per customer,
// never required. The pictures are in a private file storage, not in the
// database; customers.photo says where ("customers/<customer id>/<random>.jpg").
// Without the three settings there are no photos anywhere in the app: nothing
// else changes, and no page asks for one.

function bucket(): Bucket | null {
  const { PHOTOS_ENDPOINT: endpoint, PHOTOS_KEY_ID: keyId, PHOTOS_SECRET: secret, PHOTOS_BUCKET: name } = process.env;
  return endpoint && keyId && secret ? { endpoint, keyId, secret, name: name || "customer-photos" } : null;
}

/** Whether this site has a place for photos. */
export const photosOn = (): boolean => bucket() !== null;

/** What the pages get: undefined while photos are off, null when this customer has none. */
export const shownPhoto = (photo: string | null | undefined): string | null | undefined => (photosOn() ? (photo ?? null) : undefined);

const TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;

/** The kind of picture, from its first bytes: a file's own name and type can say anything. */
function kindOf(bytes: Uint8Array): keyof typeof TYPES | null {
  const starts = (...head: number[]) => head.every((b, i) => bytes[i] === b);
  if (starts(0xff, 0xd8, 0xff)) return "jpg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "png";
  if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

/**
 * Saves a picture and answers with its place. Every picture gets a new, random
 * place, so a browser may keep it for good, and an earlier one is never
 * overwritten.
 */
export async function savePhoto(customerId: string, bytes: Uint8Array<ArrayBuffer>): Promise<{ place: string } | { error: string }> {
  const to = bucket();
  if (!to) return { error: "Photos are not switched on yet" };
  const kind = kindOf(bytes);
  if (!kind) return { error: "Choose a photo (JPG, PNG or WebP)" };
  const place = `customers/${customerId}/${randomBytes(16).toString("hex")}.${kind}`;
  try {
    await putObject(to, place, bytes, TYPES[kind]);
  } catch (error) {
    console.error("[photos]", error instanceof Error ? error.message : error);
    return { error: "The photo could not be saved. Please try again." };
  }
  return { place };
}

/** The picture at a place, or null when it isn't there. */
export async function readPhoto(place: string): Promise<{ body: ReadableStream<Uint8Array>; type: string } | null> {
  const from = bucket();
  const type = TYPES[place.split(".").at(-1) as keyof typeof TYPES];
  if (!from || !type) return null;
  const body = await getObject(from, place);
  return body && { body, type };
}
