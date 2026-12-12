import { signOut } from "@/lib/actions/auth";
import { cn } from "@/lib/utils";

export function SignOutButton({ label = "Log out", className }: { label?: string; className?: string }) {
  return (
    <form action={signOut}>
      <button
        type="submit"
        className={cn("w-full rounded-lg px-4 py-2 text-sm font-medium text-foreground/80 hover:bg-sidebar-accent", className)}
      >
        {label}
      </button>
    </form>
  );
}
