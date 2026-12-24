"use server";

import { authorize, type UserRole } from "@/lib/auth";
import { getAdminApi } from "@/lib/auth/server";
import { BRAND } from "@/lib/brand";
import { type ActionResult, failure, fromDbError, fromZodError, success } from "@/lib/action-result";
import { createClient } from "@/lib/db/server";
import { formToObject } from "@/lib/validation/common";
import { createUserSchema, setPasswordSchema, updateProfileSchema } from "@/lib/validation/users";
import { revalidateAll } from "./revalidate";

// OWNER ONLY. Logins live in Neon Auth (its admin API answers Neon Auth
// admins only); roles, facilities and access live in public.profiles,
// written through the owner-only admin_upsert_profile() function.

const NOT_NEON_ADMIN =
  "your login needs Neon Auth's admin role (Neon console -> Auth -> Users -> ... -> Make admin), then sign in again.";

function neonError(error: { status?: number; message?: string }): string {
  return error.status === 401 || error.status === 403 ? NOT_NEON_ADMIN : (error.message ?? "Neon Auth request failed.");
}

/** Owners are Neon Auth admins (so they can manage users); deactivated users are banned, which ends their sessions. */
async function syncLogin(userId: string, role: UserRole, active: boolean): Promise<string | null> {
  const admin = getAdminApi();
  const roleResult = await admin.setRole({ userId, role: role === "owner" ? "admin" : "user" });
  if (roleResult.error) return neonError(roleResult.error);
  const banResult = active
    ? await admin.unbanUser({ userId })
    : await admin.banUser({ userId, banReason: `Deactivated in ${BRAND.short}` });
  if (banResult.error) return neonError(banResult.error);
  return null;
}

/** Creates the login in Neon Auth, then its profile. */
export async function createUser(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner");
  if (!auth.ok) return auth;
  const parsed = createUserSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  const { data, error } = await getAdminApi().createUser({
    email: v.email,
    password: v.password,
    name: v.full_name,
    role: v.role === "owner" ? "admin" : "user",
  });
  if (error || !data?.user) return failure(`Could not create the login: ${error ? neonError(error) : "no user returned."}`);

  const db = await createClient();
  const { error: profileError } = await db.rpc("admin_upsert_profile", {
    p_user_id: data.user.id,
    p_full_name: v.full_name,
    p_role: v.role,
    p_facility_id: v.facility_id ?? undefined,
    p_active: true,
  });
  revalidateAll();
  if (profileError) {
    return failure(`The login was created, but not its profile (${fromDbError(profileError).error}). Use "Give access" on it in the list.`);
  }
  return success(`${v.full_name} can now sign in`);
}

/**
 * Gives someone a new password when they forgot theirs (PLAN2 Phase 8), then
 * signs them out everywhere, so only the new password gets them back in. Not
 * for the owner's own login: she uses "Change password" in the menu.
 */
export async function setUserPassword(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner");
  if (!auth.ok) return auth;
  const parsed = setPasswordSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;
  if (v.id === auth.user.id) return failure('For your own password, use "Change password" at the bottom of the menu.');

  const admin = getAdminApi();
  const { error } = await admin.setUserPassword({ userId: v.id, newPassword: v.password });
  if (error) return failure(`Could not set the password: ${neonError(error)}`);
  const { error: revokeError } = await admin.revokeUserSessions({ userId: v.id });
  if (revokeError) return failure(`The new password is set, but signing them out elsewhere failed: ${neonError(revokeError)}`);
  return success("New password set. Tell them in person; they can change it after signing in.");
}

/** Changes name, role, facility or access; also gives access to a login without a profile. */
export async function updateProfile(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner");
  if (!auth.ok) return auth;
  const parsed = updateProfileSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  // A new login e-mail first: a taken address stops here, before anything else changes.
  const newEmail = v.email && v.email !== v.email_was ? v.email : null;
  if (newEmail) {
    const { error: emailError } = await getAdminApi().updateUser({ userId: v.id, data: { email: newEmail } });
    if (emailError) {
      const taken = /already.?exists/i.test(`${emailError.code ?? ""} ${emailError.message ?? ""}`);
      const message = taken ? "That e-mail already has a login." : `Could not change the e-mail: ${neonError(emailError)}`;
      return failure(message, { email: [message] });
    }
  }

  const db = await createClient();
  const { error } = await db.rpc("admin_upsert_profile", {
    p_user_id: v.id,
    p_full_name: v.full_name,
    p_role: v.role,
    p_facility_id: v.facility_id ?? undefined,
    p_active: v.active,
  });
  if (error) return fromDbError(error);
  revalidateAll();

  const loginError = await syncLogin(v.id, v.role, v.active);
  if (loginError) return failure(`Profile saved, but the login was not updated: ${loginError}`);
  if (!v.active) return success("User deactivated and signed out");
  return success(newEmail ? `User updated. They now sign in with ${newEmail}` : "User updated");
}
