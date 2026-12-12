"use server";

import { authorize } from "@/lib/auth";
import { type ActionResult, failure, fromDbError, fromZodError, success } from "@/lib/action-result";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { formToObject } from "@/lib/validation/common";
import { createUserSchema, updateProfileSchema } from "@/lib/validation/users";
import { revalidateAll } from "./revalidate";

/** Owner only. Creates the auth user with the Admin API (secret key, server side). */
export async function createUser(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner");
  if (!auth.ok) return auth;
  const parsed = createUserSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  const admin = createAdminClient();
  if (!admin) return failure("Set SUPABASE_SECRET_KEY on the server to add users from this screen.");

  const supabase = await createClient();
  let facilityCode: string | undefined;
  if (v.facility_id) {
    const { data: facility } = await supabase.from("facilities").select("code").eq("id", v.facility_id).maybeSingle();
    facilityCode = facility?.code;
  }

  const { data, error } = await admin.auth.admin.createUser({
    email: v.email,
    password: v.password,
    email_confirm: true,
    user_metadata: { full_name: v.full_name },
    // app_metadata can only be set with the secret key; the profile trigger trusts it
    app_metadata: { role: v.role, ...(facilityCode ? { facility_code: facilityCode } : {}) },
  });
  if (error || !data.user) return failure(error?.message ?? "Could not create the user");

  // The trigger already created the profile; make sure it matches the form.
  const { error: profileError } = await supabase
    .from("profiles")
    .update({ full_name: v.full_name, role: v.role, facility_id: v.facility_id ?? null, active: true })
    .eq("id", data.user.id);
  if (profileError) return fromDbError(profileError);

  revalidateAll();
  return success(`${v.full_name} can now sign in`);
}

/** Owner only (RLS): change name, role, facility or deactivate. */
export async function updateProfile(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner");
  if (!auth.ok) return auth;
  const parsed = updateProfileSchema.safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);
  const v = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({ full_name: v.full_name, role: v.role, facility_id: v.facility_id ?? null, active: v.active })
    .eq("id", v.id)
    .select("id");
  if (error) return fromDbError(error);
  if (!data?.length) return failure("You do not have permission to change this user.");

  revalidateAll();
  return success("User updated");
}
