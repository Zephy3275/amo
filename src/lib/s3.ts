import { createHash, createHmac } from "node:crypto";

// SERVER ONLY. Puts a file into a private S3-compatible storage (Neon Object
// Storage, Cloudflare R2, ...) and reads it back: two signed requests, so no
// extra package. scripts/test-photos.mjs checks the signature against Amazon's
// own published examples. No imports from "@/": that script loads this file directly.

export type Bucket = { endpoint: string; name: string; keyId: string; secret: string };

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();

/** The region in a storage address ("...c-5.ap-southeast-1.aws.neon.tech"); services without regions want "auto". */
export function regionOf(host: string): string {
  return host.split(".").find((part) => /^[a-z]{2}(-[a-z]+)+-\d$/.test(part)) ?? "auto";
}

/** The headers of one request, signed with AWS Signature Version 4. Names in `headers` in lower case. */
export function signedHeaders(request: {
  method: string;
  url: URL;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  keyId: string;
  secret: string;
  region: string;
  now?: Date;
}): Record<string, string> {
  const { method, url, keyId, secret, region } = request;
  const time = (request.now ?? new Date()).toISOString().replace(/[-:]|\.\d{3}/g, ""); // 20270105T020000Z
  const day = time.slice(0, 8);
  const bodyHash = sha256(request.body ?? "");
  const all: Record<string, string> = { ...request.headers, host: url.host, "x-amz-content-sha256": bodyHash, "x-amz-date": time };
  const names = Object.keys(all).sort();
  const signedNames = names.join(";");
  const canonical = [method, url.pathname, "", ...names.map((name) => `${name}:${all[name].trim()}`), "", signedNames, bodyHash].join("\n");
  const scope = `${day}/${region}/s3/aws4_request`;
  const key = ["s3", "aws4_request"].reduce<Buffer>((k, part) => hmac(k, part), hmac(hmac(`AWS4${secret}`, day), region));
  const signature = hmac(key, ["AWS4-HMAC-SHA256", time, scope, sha256(canonical)].join("\n")).toString("hex");
  delete all.host; // fetch sends it by itself
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${keyId}/${scope}, SignedHeaders=${signedNames}, Signature=${signature}` };
}

function send(bucket: Bucket, method: "GET" | "PUT", key: string, body?: Uint8Array<ArrayBuffer>, type?: string): Promise<Response> {
  const url = new URL(`/${bucket.name}/${key}`, bucket.endpoint); // our keys hold nothing that needs encoding (customers.photo)
  const headers = signedHeaders({
    method,
    url,
    headers: type ? { "content-type": type } : {},
    body,
    keyId: bucket.keyId,
    secret: bucket.secret,
    region: regionOf(url.hostname),
  });
  return fetch(url, { method, headers, body, cache: "no-store", signal: AbortSignal.timeout(20_000) });
}

/** Throws when the storage doesn't take it. */
export async function putObject(bucket: Bucket, key: string, body: Uint8Array<ArrayBuffer>, type: string): Promise<void> {
  const response = await send(bucket, "PUT", key, body, type);
  if (!response.ok) throw new Error(`storage PUT: HTTP ${response.status} ${(await response.text().catch(() => "")).slice(0, 300)}`);
}

/** null: there is no such file. Throws on any other trouble. */
export async function getObject(bucket: Bucket, key: string): Promise<ReadableStream<Uint8Array> | null> {
  const response = await send(bucket, "GET", key);
  if (response.status === 404) return null;
  if (!response.ok || !response.body) throw new Error(`storage GET: HTTP ${response.status}`);
  return response.body;
}
