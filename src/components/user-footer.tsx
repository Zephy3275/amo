import { ChangePasswordDialog, type ChangePasswordLabels } from "@/components/forms/change-password-dialog";
import { SignOutButton } from "@/components/sign-out-button";

export function UserFooter({
  name,
  email,
  detail,
  signOutLabel,
  passwordLabels,
}: {
  name: string;
  email: string;
  detail?: string;
  signOutLabel?: string;
  /** Shows "Change password" above "Log out" (lib/account-labels.ts). */
  passwordLabels?: ChangePasswordLabels;
}) {
  return (
    <div className="space-y-2">
      <div className="px-4">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="truncate text-[13px] text-muted-foreground">{email}</p>
        {detail ? <p className="truncate text-[12px] text-muted-foreground">{detail}</p> : null}
      </div>
      <div>
        {passwordLabels ? <ChangePasswordDialog labels={passwordLabels} /> : null}
        <SignOutButton label={signOutLabel} />
      </div>
    </div>
  );
}
