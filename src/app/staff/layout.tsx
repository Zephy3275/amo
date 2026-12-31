import { getTranslations } from "next-intl/server";
import { AppShell } from "@/components/app-shell";
import { LocaleSwitcher } from "@/components/locale-switcher";
import type { NavItem } from "@/components/nav-links";
import { UserFooter } from "@/components/user-footer";
import { passwordLabels } from "@/lib/account-labels";
import { requireRole } from "@/lib/auth";
import { FEATURES } from "@/lib/features";

// Sales staff and plant/warehouse operators. Screens are translated (EN/KM)
// and scoped to the user's own facility; RLS enforces the same scope.
export default async function StaffLayout({ children }: LayoutProps<"/staff">) {
  const user = await requireRole("staff_sales", "staff_ops");
  const t = await getTranslations();
  const sales = user.profile.role === "staff_sales";
  const items: NavItem[] = [
    { href: "/staff", label: t("nav.home"), exact: true },
    ...(sales
      ? [
          { href: "/staff/orders/new", label: t("nav.newOrder") },
          { href: "/staff/customers", label: t("menu.customers") },
          { href: "/staff/payments/new", label: t("nav.recordPayment") },
        ]
      : FEATURES.stock
        ? [{ href: "/staff/movements/new", label: t("nav.recordMovement") }]
        : []),
    ...(FEATURES.tanks ? [{ href: "/staff/tanks", label: t("nav.tanks") }] : []),
  ];

  return (
    <AppShell
      label={t("common.staffPortal")}
      items={items}
      topRight={<LocaleSwitcher />}
      footer={
        <UserFooter
          name={user.profile.full_name}
          email={user.email}
          detail={FEATURES.stock && user.profile.facility ? `${user.profile.facility.code} · ${user.profile.facility.name}` : undefined}
          signOutLabel={t("common.signOut")}
          passwordLabels={await passwordLabels()}
        />
      }
    >
      {user.profile.facility ? (
        children
      ) : (
        <p className="mx-auto max-w-lg rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">{t("staff.noFacility")}</p>
      )}
    </AppShell>
  );
}
