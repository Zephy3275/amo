import { cache } from "react";
import { redirect } from "next/navigation";
import { getSessionToken } from "@/lib/auth/token";
import type { Enums } from "@/lib/database.types";
import { createClient } from "@/lib/db/server";

export type UserRole = Enums<"user_role">;

export type Profile = {
  id: string;
  full_name: string;
  role: UserRole;
  facility_id: string | null;
  active: boolean;
  facility: { id: string; code: string; name: string } | null;
};

export type CurrentUser = { id: string; email: string; profile: Profile | null };
export type AuthedUser = { id: string; email: string; profile: Profile };

export const ROLE_LABELS: Record<UserRole, string> = {
  owner: "Owner",
  manager: "Manager",
  staff_sales: "Sales staff",
  staff_ops: "Plant / warehouse",
  customer: "Customer",
};

/** Where each role lands after login. */
export function homeFor(role: UserRole): string {
  switch (role) {
    case "owner":
    case "manager":
      return "/admin";
    case "staff_sales":
    case "staff_ops":
      return "/staff";
    case "customer":
      return "/portal";
  }
}

/**
 * The signed-in user (identity from the JWT that Neon Auth issued for this
 * request's session cookie, see lib/auth/token.ts) plus their profile,
 * read through the Data API as that user. Cached for one request.
 * A login without a profile row gets `profile: null`: no access.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await getSessionToken();
  if (!session) return null;

  const db = await createClient();
  const { data: profile, error } = await db
    .from("profiles")
    .select("id, full_name, role, facility_id, active, facility:facilities(id, code, name)")
    .eq("id", session.userId)
    .maybeSingle();
  if (error) console.error("[auth] profile lookup failed:", error.message);

  return { id: session.userId, email: session.email, profile: profile ?? null };
});

/** Page/layout guard: redirects unless the user is active and has one of `roles`. */
export async function requireRole(...roles: UserRole[]): Promise<AuthedUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const profile = user.profile;
  if (!profile || !profile.active) redirect("/login?error=inactive");
  if (!roles.includes(profile.role)) redirect(homeFor(profile.role));
  return { id: user.id, email: user.email, profile };
}

/** Server Action guard: returns an error result instead of redirecting. */
export async function authorize(
  ...roles: UserRole[]
): Promise<{ ok: true; user: AuthedUser } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  const profile = user?.profile;
  if (!user || !profile || !profile.active) {
    return { ok: false, error: "Your session has expired. Please sign in again." };
  }
  if (!roles.includes(profile.role)) {
    return { ok: false, error: "You do not have permission to do this." };
  }
  return { ok: true, user: { id: user.id, email: user.email, profile } };
}
