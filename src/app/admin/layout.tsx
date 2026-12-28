import { AppShell } from "@/components/app-shell";
import type { NavItem } from "@/components/nav-links";
import { UserFooter } from "@/components/user-footer";
import { passwordLabels } from "@/lib/account-labels";
import { requireRole, ROLE_LABELS } from "@/lib/auth";
import { FEATURES } from "@/lib/features";

// Owner + manager only. Each page still relies on RLS for the data itself.
export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const user = await requireRole("owner", "manager");
  const items: NavItem[] = [
    { href: "/admin", label: "Dashboard", exact: true },
    { href: "/admin/orders", label: "Orders" },
    { href: "/admin/payments", label: "Payments" },
    { href: "/admin/receivables", label: "Receivables" },
    { href: "/admin/customers", label: "Customers" },
    { href: "/admin/products", label: "Products" },
    ...(FEATURES.stock ? [{ href: "/admin/facilities", label: "Facilities" }] : []),
    ...(FEATURES.tanks ? [{ href: "/admin/tanks", label: "Tanks" }] : []),
    ...(FEATURES.production ? [{ href: "/admin/production", label: "Production" }] : []),
    ...(FEATURES.stock ? [{ href: "/admin/movements", label: "Movements" }] : []),
    ...(user.profile.role === "owner"
      ? [
          { href: "/admin/pay", label: "Sales pay" },
          { href: "/admin/users", label: "Users" },
        ]
      : []),
  ];
  return (
    <AppShell
      label="Admin"
      items={items}
      footer={
        <UserFooter
          name={user.profile.full_name}
          email={user.email}
          detail={ROLE_LABELS[user.profile.role]}
          passwordLabels={await passwordLabels("en")}
        />
      }
    >
      {children}
    </AppShell>
  );
}
