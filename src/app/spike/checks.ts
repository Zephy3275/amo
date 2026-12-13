// THROWAWAY (NEXT-STEPS-NEON.md B0). Server-only helpers for /spike.
import { headers } from "next/headers";
import { fetchWithToken, NeonPostgrestClient } from "@neon/postgrest-js";
import { getAuth } from "@/lib/auth/server";
import { NEON_AUTH_BASE_URL, NEON_DATA_API_URL } from "@/lib/env";

export type Probe = { method: string; jwt: boolean; detail: string; token: string | null };
export type Check = { name: string; pass: boolean; detail: string };

const isJwt = (t: unknown): t is string => typeof t === "string" && t.split(".").length === 3;
const describe = (t: unknown) =>
  typeof t !== "string"
    ? `no token (${t === null ? "null" : typeof t})`
    : `${t.split(".").length === 3 ? "JWT" : "not a JWT (opaque string)"}, ${t.length} chars`;
export const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/** Decodes the payload only (no verification): for display, never for trust. */
export function claimsOf(jwt: string): Record<string, unknown> | null {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

async function neonAuthCookies(): Promise<string> {
  const cookie = (await headers()).get("cookie") ?? "";
  return cookie
    .split(";")
    .map((c) => c.trim())
    .filter((c) => c.includes("neon-auth"))
    .join("; ");
}

const authUrl = (path: string) =>
  new URL(path, NEON_AUTH_BASE_URL.endsWith("/") ? NEON_AUTH_BASE_URL : `${NEON_AUTH_BASE_URL}/`);

/** The JWT getters from B0 step 3, in order, plus a raw GET /token fallback. */
export async function probeJwts(sessionToken: unknown): Promise<Probe[]> {
  const probes: Probe[] = [
    {
      method: "1. getSession() -> data.session.token",
      jwt: isJwt(sessionToken),
      detail: describe(sessionToken),
      token: isJwt(sessionToken) ? sessionToken : null,
    },
  ];

  try {
    // @neon/auth 0.8.2 builds auth.token() at runtime (GET /token) but types it
    // as `unknown`; the result has Better Auth's usual { data, error } shape.
    const token = getAuth().token as () => Promise<{
      data: { token?: unknown } | null;
      error: { status: number; message: string } | null;
    }>;
    const { data, error } = await token();
    const t = data?.token;
    probes.push({
      method: "2. auth.token() (GET /token through @neon/auth)",
      jwt: isJwt(t),
      detail: error ? `error ${error.status}: ${error.message}` : describe(t),
      token: isJwt(t) ? t : null,
    });
  } catch (e) {
    probes.push({ method: "2. auth.token() (GET /token through @neon/auth)", jwt: false, detail: `threw ${errText(e)}`, token: null });
  }

  for (const [method, path] of [
    ["3. set-auth-jwt header of GET /get-session (raw fetch)", "get-session"],
    ["4. GET /token (raw fetch, Set-Cookie ignored)", "token"],
  ] as const) {
    try {
      const res = await fetch(authUrl(path), { headers: { cookie: await neonAuthCookies() }, cache: "no-store" });
      const t = path === "get-session" ? res.headers.get("set-auth-jwt") : (await res.json().catch(() => null))?.token;
      probes.push({ method, jwt: isJwt(t), detail: `HTTP ${res.status}, ${describe(t)}`, token: isJwt(t) ? t : null });
    } catch (e) {
      probes.push({ method, jwt: false, detail: `threw ${errText(e)}`, token: null });
    }
  }
  return probes;
}

export function spikeClient(jwt: string | null) {
  return new NeonPostgrestClient({
    dataApiUrl: NEON_DATA_API_URL,
    options: { global: { fetch: fetchWithToken(async () => jwt) } },
  });
}

/** Every PostgREST feature the app's 72 call sites rely on, on the spike tables. */
export async function runChecks(jwt: string, me: string): Promise<Check[]> {
  const db = spikeClient(jwt);
  const out: Check[] = [];
  const add = (name: string, pass: boolean, detail: unknown) =>
    out.push({ name, pass, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  const attempt = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      add(name, false, `threw ${errText(e)}`);
    }
  };

  await attempt("auth.uid() in Postgres = session user id (rpc, no args)", async () => {
    const { data, error } = await db.rpc("spike_whoami");
    add("auth.uid() in Postgres = session user id (rpc, no args)", !error && data === me, error?.message ?? data);
  });

  await attempt("Embeds with FK hints (two FKs to the same table)", async () => {
    const { data, error } = await db
      .from("spike_moves")
      .select("qty, from_tank:spike_tanks!spike_moves_from_tank_id_fkey(code), to_tank:spike_tanks!spike_moves_to_tank_id_fkey(code)")
      .order("qty");
    // Untyped client: postgrest-js types embeds as arrays; the API returns objects.
    const rows = data as unknown as { from_tank: { code: string } | null; to_tank: { code: string } | null }[] | null;
    const ok =
      !error &&
      (rows?.length ?? 0) === 3 &&
      rows!.some((r) => r.from_tank?.code === "SPK-A" && r.to_tank?.code === "SPK-B");
    add("Embeds with FK hints (two FKs to the same table)", ok, error?.message ?? data);
  });

  await attempt("!inner embed + filters on the embed alias (.gte / .in)", async () => {
    const { data, error } = await db
      .from("spike_items")
      .select("qty, ord:spike_orders!inner(status, confirmed_at)")
      .gte("ord.confirmed_at", "2000-01-01")
      .in("ord.status", ["confirmed", "delivered"]);
    const rows = data as unknown as { ord: { status: string } | null }[] | null;
    const ok = !error && rows?.length === 2 && rows.every((r) => r.ord?.status === "confirmed");
    add("!inner embed + filters on the embed alias (.gte / .in)", ok, error?.message ?? data);
  });

  await attempt("count: 'exact', head: true", async () => {
    const { data, count, error } = await db.from("spike_orders").select("id", { count: "exact", head: true });
    add("count: 'exact', head: true", !error && count === 2 && data === null, error?.message ?? { count, data });
  });

  await attempt(".range() with count", async () => {
    const { data, count, error } = await db.from("spike_orders").select("code", { count: "exact" }).order("code").range(0, 0);
    add(".range() with count", !error && data?.length === 1 && count === 2, error?.message ?? { count, data });
  });

  await attempt(".or() with ilike *wildcards*", async () => {
    const { data, error } = await db.from("spike_orders").select("code").or("code.ilike.*01*,status.eq.nothing");
    add(".or() with ilike *wildcards*", !error && data?.length === 1 && data[0].code === "SPK-01", error?.message ?? data);
  });

  await attempt(".is(null) + .maybeSingle()", async () => {
    const { data, error } = await db.from("spike_orders").select("code").is("confirmed_at", null).maybeSingle();
    add(".is(null) + .maybeSingle()", !error && data?.code === "SPK-02", error?.message ?? data);
  });

  await attempt(".single() on no rows gives an error", async () => {
    const { data, error } = await db.from("spike_orders").select("code").eq("code", "nope").single();
    add(".single() on no rows gives an error", !!error && data === null, error ? `${error.code}: ${error.message}` : data);
  });

  await attempt("security_invoker view", async () => {
    const { data, error } = await db.from("spike_levels").select("code, level").order("code");
    const levelA = data?.find((r) => r.code === "SPK-A")?.level;
    add("security_invoker view", !error && Number(levelA) === 700, error?.message ?? data);
  });

  await attempt("raise exception text comes back in error.message (rpc, named arg)", async () => {
    const message = "Tank SPK-A would exceed its capacity";
    const { error } = await db.rpc("spike_fail", { p_message: message });
    add(
      "raise exception text comes back in error.message (rpc, named arg)",
      error?.message === message,
      error ? `${error.code}: ${error.message}` : "no error",
    );
  });

  await attempt("RLS: only my own rows come back", async () => {
    const { data, error } = await db.from("spike_moves").select("user_id");
    add("RLS: only my own rows come back", !error && (data?.length ?? 0) > 0 && data!.every((r) => r.user_id === me), error?.message ?? `${data?.length} rows`);
  });

  await attempt("RLS: inserting a row for another user is refused", async () => {
    const { error } = await db
      .from("spike_moves")
      .insert({ qty: 1, user_id: "00000000-0000-0000-0000-000000000000" });
    add("RLS: inserting a row for another user is refused", !!error, error ? `${error.code}: ${error.message}` : "insert succeeded (BAD)");
  });

  await attempt("No JWT: the Data API refuses or returns nothing", async () => {
    const res = await fetch(`${NEON_DATA_API_URL}/spike_moves?select=qty`, { cache: "no-store" });
    const body = await res.text();
    add("No JWT: the Data API refuses or returns nothing", !res.ok || body.trim() === "[]", `HTTP ${res.status} ${body.slice(0, 200)}`);
  });

  return out;
}
