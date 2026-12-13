import { cache } from "react";
import { headers } from "next/headers";
import { isNeonConfigured, NEON_AUTH_BASE_URL } from "@/lib/env";

// SERVER ONLY. Who is signed in, and the token the Data API needs.
//
// One GET {Neon Auth}/token per request, sent with the browser's Neon Auth
// cookies, returns a short-lived JWT (about 15 minutes) whose `sub` is the
// user id. It doubles as the proof of identity: it comes straight from
// Neon Auth, never from the browser. It is never stored or sent to the
// browser. Unlike the @neon/auth server methods this never writes cookies,
// so it is safe in Server Components; proxy.ts keeps the session fresh.

export type SessionToken = { jwt: string; userId: string; email: string };

const NEON_AUTH_COOKIE = "neon-auth";

/** The raw Cookie header, limited to Neon Auth's cookies (raw, so signed values stay byte-exact). */
function neonAuthCookies(cookieHeader: string | null): string {
  return (cookieHeader ?? "")
    .split(";")
    .map((c) => c.trim())
    .filter((c) => c.slice(0, c.indexOf("=")).includes(NEON_AUTH_COOKIE))
    .join("; ");
}

/** Reads the payload without verifying it: only for a token we just got from Neon Auth ourselves. */
function payloadOf(jwt: string): Record<string, unknown> | null {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export const getSessionToken = cache(async (): Promise<SessionToken | null> => {
  if (!isNeonConfigured()) return null;
  const cookie = neonAuthCookies((await headers()).get("cookie"));
  if (!cookie) return null;

  let response: Response;
  try {
    const base = NEON_AUTH_BASE_URL.endsWith("/") ? NEON_AUTH_BASE_URL : `${NEON_AUTH_BASE_URL}/`;
    response = await fetch(new URL("token", base), { headers: { cookie }, cache: "no-store" });
  } catch (error) {
    console.error("[auth] Neon Auth /token unreachable:", error instanceof Error ? error.message : error);
    return null;
  }
  if (!response.ok) return null; // 401: no valid session

  const body = (await response.json().catch(() => null)) as { token?: unknown } | null;
  const jwt = typeof body?.token === "string" ? body.token : null;
  const claims = jwt ? payloadOf(jwt) : null;
  if (!jwt || typeof claims?.sub !== "string") return null;
  return { jwt, userId: claims.sub, email: typeof claims.email === "string" ? claims.email : "" };
});
