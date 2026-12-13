// THROWAWAY (NEXT-STEPS-NEON.md B0): proves that server code can call the
// Neon Data API as the signed-in Neon Auth user, with RLS applied.
// Delete this folder and scripts/spike-db.mjs once B0 is settled.
import { getAuth } from "@/lib/auth/server";
import { isNeonConfigured } from "@/lib/env";
import { spikeSeedMine, spikeSignIn, spikeSignOut, spikeSignUp } from "./actions";
import { type Check, claimsOf, errText, type Probe, probeJwts, runChecks } from "./checks";

export const dynamic = "force-dynamic";

const box = "rounded-md border bg-white p-4";
const input = "rounded border px-2 py-1 text-sm";
const button = "rounded bg-black px-3 py-1 text-sm text-white";

function Row({ ok, name, detail }: { ok: boolean; name: string; detail: string }) {
  return (
    <tr className="border-t align-top">
      <td className={`py-1 pr-3 font-semibold ${ok ? "text-green-700" : "text-red-700"}`}>{ok ? "PASS" : "FAIL"}</td>
      <td className="py-1 pr-3">{name}</td>
      <td className="py-1 font-mono text-xs break-all">{detail}</td>
    </tr>
  );
}

export default async function SpikePage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;

  if (!isNeonConfigured()) {
    return (
      <main className="mx-auto max-w-3xl p-6 text-sm">
        Neon is not configured. Fill in NEON_AUTH_BASE_URL, NEON_AUTH_COOKIE_SECRET and NEON_DATA_API_URL in
        .env.local (NEXT-STEPS-NEON.md Part A), then restart <code>npm run dev</code>.
      </main>
    );
  }

  let userId: string | null = null;
  let email = "";
  let sessionError = "";
  let sessionToken: unknown;
  try {
    const { data, error } = await getAuth().getSession();
    userId = data?.user?.id ?? null;
    email = data?.user?.email ?? "";
    sessionToken = data?.session?.token;
    if (error) sessionError = `${error.status} ${error.message}`;
  } catch (e) {
    sessionError = `getSession() threw ${errText(e)}`;
  }

  let probes: Probe[] = [];
  let checks: Check[] = [];
  let claims: Record<string, unknown> | null = null;
  if (userId) {
    probes = await probeJwts(sessionToken);
    const jwt = probes.find((p) => p.jwt)?.token ?? null;
    if (jwt) {
      const c = claimsOf(jwt);
      // Show claim names and the identity claims only; never the token itself.
      claims = c && {
        sub: c.sub,
        role: c.role,
        aud: c.aud,
        iss: c.iss,
        email: c.email,
        lifetime_seconds: Number(c.exp) - Number(c.iat),
        claim_names: Object.keys(c),
      };
      checks = await runChecks(jwt, userId);
    }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-6 text-sm">
      <h1 className="text-lg font-semibold">B0 spike: Neon Auth JWT → Neon Data API from server code</h1>
      {msg && <p className="rounded bg-amber-50 p-2">{msg}</p>}

      <section className={box}>
        <h2 className="mb-2 font-semibold">1. Session</h2>
        <p>
          {userId ? (
            <>
              Signed in as <b>{email}</b>, user id <code>{userId}</code>
            </>
          ) : (
            "Signed out."
          )}
          {sessionError && <span className="text-red-700"> Session error: {sessionError}</span>}
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <form className="flex flex-wrap gap-2">
            <input name="email" defaultValue="spike-a@oily.test" className={input} />
            <input name="password" type="password" defaultValue="Spike-test-2026" className={input} />
            <button formAction={spikeSignUp} className={button}>Sign up</button>
            <button formAction={spikeSignIn} className={button}>Sign in</button>
          </form>
          {userId && (
            <>
              <form action={spikeSignOut}>
                <button className={button}>Sign out</button>
              </form>
              <form action={spikeSeedMine}>
                <button className={button}>Add my sample rows</button>
              </form>
            </>
          )}
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          Do it with two users (spike-a@ and spike-b@oily.test): sign up, Add my sample rows, check the table; sign out, repeat.
        </p>
      </section>

      {userId && (
        <section className={box}>
          <h2 className="mb-2 font-semibold">2. Getting the JWT on the server</h2>
          <table className="w-full">
            <tbody>
              {probes.map((p) => (
                <Row key={p.method} ok={p.jwt} name={p.method} detail={p.detail} />
              ))}
            </tbody>
          </table>
          {claims && <pre className="mt-2 overflow-x-auto rounded bg-neutral-50 p-2 text-xs">{JSON.stringify(claims, null, 2)}</pre>}
        </section>
      )}

      {checks.length > 0 && (
        <section className={box}>
          <h2 className="mb-2 font-semibold">
            3. Data API as this user ({checks.filter((c) => c.pass).length}/{checks.length} pass)
          </h2>
          <table className="w-full">
            <tbody>
              {checks.map((c) => (
                <Row key={c.name} ok={c.pass} name={c.name} detail={c.detail} />
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}
