import { SignOutButton } from "@/components/sign-out-button";

export function UserFooter({ name, email, detail, signOutLabel }: { name: string; email: string; detail?: string; signOutLabel?: string }) {
  return (
    <div className="space-y-2">
      <div className="px-4">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="truncate text-[13px] text-muted-foreground">{email}</p>
        {detail ? <p className="truncate text-[12px] text-muted-foreground">{detail}</p> : null}
      </div>
      <SignOutButton label={signOutLabel} />
    </div>
  );
}
