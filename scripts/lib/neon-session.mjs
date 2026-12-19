// Scripts only (seed.mjs, test-rls.mjs): talk to Neon Auth over HTTP the
// way the browser does, and get a user's Data API JWT.
//
// POST requests carry an Origin header, which Better Auth checks against the
// branch's allowed domains: http://localhost:3000 by default (NEXT-STEPS-NEON
// A3 allows localhost). Override with AUTH_ORIGIN if you use another port.
import { fetchWithToken, NeonPostgrestClient } from "@neon/postgrest-js";

export const ORIGIN = process.env.AUTH_ORIGIN ?? "http://localhost:3000";

function authUrl(path) {
  const base = process.env.NEON_AUTH_BASE_URL;
  if (!base) throw new Error("NEON_AUTH_BASE_URL is missing from .env.local");
  return new URL(path, base.endsWith("/") ? base : `${base}/`);
}

async function post(path, body) {
  const res = await fetch(authUrl(path), {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify(body),
  });
  return { res, data: await res.json().catch(() => null) };
}

const describe = (res, data) => `HTTP ${res.status} ${data?.code ?? ""} ${data?.message ?? res.statusText}`.replace(/\s+/g, " ").trim();
// Better Auth answers 403 for a refused origin, but also for e.g. a banned user.
const originHint = (res, data) =>
  res.status === 403 && /origin/i.test(`${data?.code ?? ""} ${data?.message ?? ""}`)
    ? ` (is ${ORIGIN} an allowed domain in Neon Auth on this branch?)`
    : "";

/** Creates a login. Returns the user, or `exists: true` when the e-mail is taken. */
export async function signUp({ email, password, name }) {
  const { res, data } = await post("sign-up/email", { email, password, name });
  if (res.ok && data?.user?.id) return { user: data.user, exists: false };
  if (/exist/i.test(`${data?.code ?? ""} ${data?.message ?? ""}`)) return { user: null, exists: true };
  throw new Error(`sign-up ${email}: ${describe(res, data)}${originHint(res, data)}`);
}

/** Signs in; returns the user and the session cookies to send back. */
export async function signIn(email, password) {
  const { res, data } = await post("sign-in/email", { email, password });
  if (!res.ok || !data?.user?.id) {
    throw new Error(`sign-in ${email}: ${describe(res, data)}${originHint(res, data)}`);
  }
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return { user: data.user, cookie };
}

/** The Data API JWT (about 15 minutes) for a signed-in session. */
export async function getJwt(cookie) {
  const res = await fetch(authUrl("token"), { headers: { cookie } });
  const data = await res.json().catch(() => null);
  if (!res.ok || typeof data?.token !== "string") throw new Error(`GET /token: ${describe(res, data)}`);
  return data.token;
}

/** Signs in and returns { user, jwt, db }: db queries the Data API as that user. */
export async function signInToDataApi(email, password) {
  const { user, cookie } = await signIn(email, password);
  const jwt = await getJwt(cookie);
  return { user, jwt, db: dataApi(jwt) };
}

/** A Data API client; without a JWT the requests are anonymous. */
export function dataApi(jwt = null) {
  const dataApiUrl = process.env.NEON_DATA_API_URL;
  if (!dataApiUrl) throw new Error("NEON_DATA_API_URL is missing from .env.local");
  return jwt
    ? new NeonPostgrestClient({ dataApiUrl, options: { global: { fetch: fetchWithToken(async () => jwt) } } })
    : new NeonPostgrestClient({ dataApiUrl });
}
