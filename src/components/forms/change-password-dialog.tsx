"use client";

import { Field } from "@/components/field";
import { Input } from "@/components/ui/input";
import { changeOwnPassword } from "@/lib/actions/auth";
import { FormDialog } from "./form-dialog";

/** The words on the dialog: English on the admin screens, the staff member's language on theirs. */
export type ChangePasswordLabels = {
  title: string;
  hint: string;
  current: string;
  next: string;
  repeat: string;
  save: string;
  cancel: string;
  saving: string;
};

/** "Change password" at the bottom of the menu, for every signed-in user. */
export function ChangePasswordDialog({ labels }: { labels: ChangePasswordLabels }) {
  return (
    <FormDialog
      title={labels.title}
      description={labels.hint}
      triggerLabel={labels.title}
      triggerVariant="ghost"
      triggerClassName="h-auto w-full rounded-lg px-4 py-2 text-sm font-medium text-foreground/80 hover:bg-sidebar-accent"
      action={changeOwnPassword}
      submitLabel={labels.save}
      cancelLabel={labels.cancel}
      pendingLabel={labels.saving}
      className="sm:max-w-md"
    >
      {(err) => (
        <>
          <Field label={labels.current} error={err("current_password")}>
            <Input name="current_password" type="password" autoComplete="current-password" required />
          </Field>
          <Field label={labels.next} error={err("new_password")}>
            <Input name="new_password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required />
          </Field>
          <Field label={labels.repeat} error={err("repeat_password")}>
            <Input name="repeat_password" type="password" autoComplete="new-password" required />
          </Field>
        </>
      )}
    </FormDialog>
  );
}
