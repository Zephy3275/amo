import { Brand } from "@/components/brand";
import { SignOutButton } from "@/components/sign-out-button";
import { requireRole } from "@/lib/auth";

export const metadata = { title: "Customer portal" };

// Phase 4 (not built yet): own orders, statements and balance. The database
// already scopes customers to their own rows, so this page only needs UI.
export default async function PortalPage() {
  const user = await requireRole("customer");
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 text-center">
        <Brand label="Portal" className="justify-center" />
        <h1 className="mt-6 text-xl font-bold">Welcome, {user.profile.full_name}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The customer portal (your orders, statements and balance) is planned for Phase 4.
        </p>
        <div className="mt-6">
          <SignOutButton />
        </div>
      </div>
    </div>
  );
}
