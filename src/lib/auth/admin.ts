import { neonAuthGet } from "@/lib/auth/token";

// SERVER ONLY. Neon Auth's admin API, used by the owner's Users page. It
// only answers a login that has Neon Auth's own `admin` role: our owners get
// it (lib/actions/users.ts keeps it in step with the `owner` profile role).

export type NeonUser = {
  id: string;
  email: string;
  name: string;
  banned: boolean;
  createdAt: string | null;
};

type RawUser = { id?: unknown; email?: unknown; name?: unknown; banned?: unknown; createdAt?: unknown };

/** Every login in Neon Auth, or the HTTP status when the caller may not list them (403: not a Neon Auth admin). */
export async function listNeonUsers(): Promise<{ ok: true; users: NeonUser[] } | { ok: false; status: number }> {
  const { status, data } = await neonAuthGet<{ users?: RawUser[] }>("admin/list-users", { limit: "1000" });
  if (!Array.isArray(data?.users)) return { ok: false, status };
  return {
    ok: true,
    users: data.users
      .filter((u): u is RawUser & { id: string } => typeof u.id === "string")
      .map((u) => ({
        id: u.id,
        email: typeof u.email === "string" ? u.email : "",
        name: typeof u.name === "string" ? u.name : "",
        banned: u.banned === true,
        createdAt: typeof u.createdAt === "string" ? u.createdAt : null,
      })),
  };
}
