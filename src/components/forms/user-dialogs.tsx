"use client";

import { KeyRoundIcon, PencilIcon, PlusIcon, RotateCcwKeyIcon } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { createUser, setUserPassword, updateProfile } from "@/lib/actions/users";
import { ROLE_OPTIONS } from "@/lib/roles";
import { CheckboxField, FormDialog } from "./form-dialog";
import type { FacilityOption } from "./types";

function RoleAndFacility({
  facilities,
  defaultRole,
  defaultFacilityId,
  err,
}: {
  facilities: FacilityOption[];
  defaultRole: string;
  defaultFacilityId?: string | null;
  err: (n: string) => string | undefined;
}) {
  const [role, setRole] = useState(defaultRole);
  const staff = role === "staff_sales" || role === "staff_ops";
  // One facility (production while facilities are hidden, PLAN2 Phase 8): no
  // field at all. Staff get that facility; owners and managers keep theirs (none).
  const only = facilities.length === 1 ? facilities[0] : null;
  return (
    <div className={only ? "grid gap-3" : "grid grid-cols-2 gap-3"}>
      {only ? <input type="hidden" name="facility_id" value={staff ? only.id : (defaultFacilityId ?? "")} /> : null}
      <Field label="Role" error={err("role")}>
        <NativeSelect name="role" value={role} onChange={(e) => setRole(e.target.value)}>
          {ROLE_OPTIONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {only ? null : (
        <Field label="Facility" optional={!staff} error={err("facility_id")} hint={staff ? "Staff only see this facility" : undefined}>
          <NativeSelect name="facility_id" defaultValue={defaultFacilityId ?? ""} required={staff}>
            <option value="">—</option>
            {facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.code} · {f.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
    </div>
  );
}

export function CreateUserDialog({ facilities, enabled }: { facilities: FacilityOption[]; enabled: boolean }) {
  return (
    <FormDialog
      title="Add user"
      description={
        enabled
          ? "Creates the login in Neon Auth, then its profile. Share the password with the person; they can change it later."
          : "Your login is not a Neon Auth admin yet, so users cannot be created here (see the note on this page)."
      }
      triggerLabel={<><PlusIcon /> Add User</>}
      triggerSize="lg"
      action={createUser}
      submitLabel="Create user"
    >
      {(err) => (
        <>
          <Field label="Full name" error={err("full_name")}>
            <Input name="full_name" required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="E-mail" error={err("email")}>
              <Input name="email" type="email" required autoComplete="off" />
            </Field>
            <Field label="Temporary password" error={err("password")}>
              <Input name="password" type="text" minLength={8} required autoComplete="new-password" />
            </Field>
          </div>
          <RoleAndFacility facilities={facilities} defaultRole="staff_sales" err={err} />
        </>
      )}
    </FormDialog>
  );
}

/** The owner gives someone a new password when they forgot theirs; they are signed out everywhere. */
export function SetPasswordDialog({ user }: { user: { id: string; fullName: string } }) {
  return (
    <FormDialog
      title={`New password for ${user.fullName}`}
      description='For a forgotten password. They are signed out on every device and sign in with this one: tell them in person. Afterwards they can pick their own ("Change password", bottom of the menu).'
      triggerLabel={<RotateCcwKeyIcon />}
      triggerVariant="ghost"
      triggerSize="icon-sm"
      triggerAriaLabel="Set password"
      action={setUserPassword}
      submitLabel="Set password"
    >
      {(err) => (
        <>
          <input type="hidden" name="id" value={user.id} />
          <Field label="New password" error={err("password")} hint="At least 8 characters">
            <Input name="password" type="text" minLength={8} maxLength={72} required autoComplete="new-password" />
          </Field>
        </>
      )}
    </FormDialog>
  );
}

export function EditUserDialog({
  user,
  facilities,
  grantAccess = false,
}: {
  /** email: their login (null when Neon Auth's user list could not be read: then it can't be changed here). */
  user: { id: string; fullName: string; email: string | null; role: string; facilityId: string | null; active: boolean };
  facilities: FacilityOption[];
  /** A Neon Auth login without a profile (e.g. a self sign-up): saving gives it access. */
  grantAccess?: boolean;
}) {
  return (
    <FormDialog
      title={grantAccess ? `Give access to ${user.fullName}` : `Edit ${user.fullName}`}
      description={
        grantAccess
          ? "This login has no profile, so it sees nothing. Pick a role (and a facility for staff) to give it access."
          : "Role changes apply on the user's next page load. Deactivating also blocks the login and signs the user out; their history stays."
      }
      triggerLabel={grantAccess ? <KeyRoundIcon /> : <PencilIcon />}
      triggerVariant="ghost"
      triggerSize="icon-sm"
      triggerAriaLabel={grantAccess ? "Give access" : "Edit user"}
      action={updateProfile}
    >
      {(err) => (
        <>
          <input type="hidden" name="id" value={user.id} />
          <Field label="Full name" error={err("full_name")}>
            <Input name="full_name" defaultValue={user.fullName} required />
          </Field>
          {user.email !== null ? (
            <Field label="E-mail" error={err("email")} hint="Their login: they sign in with it from now on. Nothing is sent to it.">
              <input type="hidden" name="email_was" value={user.email} />
              <Input name="email" type="email" defaultValue={user.email} required autoComplete="off" />
            </Field>
          ) : null}
          <RoleAndFacility facilities={facilities} defaultRole={user.role} defaultFacilityId={user.facilityId} err={err} />
          <CheckboxField name="active" label="Active" defaultChecked={user.active} hint="Inactive users cannot see any data (RLS)." />
        </>
      )}
    </FormDialog>
  );
}
