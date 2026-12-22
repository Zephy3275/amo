import { BanknoteIcon, ClipboardPlusIcon, CylinderIcon, ShuffleIcon } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { moneyLines, sumByCurrency } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { StatCard, StatValueLines } from "@/components/stat-card";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/status-badges";
import { StockCards } from "@/components/stock-cards";
import { TankCards } from "@/components/tank-cards";
import { requireRole } from "@/lib/auth";
import { fetchTankLevels, OPEN_STATUSES, toOrderBalance } from "@/lib/data";
import { FEATURES } from "@/lib/features";
import { formatLongDate, formatMoney, formatQty, formatTime, khDayStartISO, soldParts } from "@/lib/format";
import { createClient } from "@/lib/db/server";
import { stockByProduct } from "@/lib/stock";

export const metadata = { title: "Home" };

export default async function StaffHome() {
  const user = await requireRole("staff_sales", "staff_ops");
  const t = await getTranslations();
  const locale = await getLocale();
  const sales = user.profile.role === "staff_sales";
  const facilityId = user.profile.facility_id;
  const db = await createClient();

  const [tanks, todayRes, openRes] = await Promise.all([
    FEATURES.stock ? fetchTankLevels(db, { facilityId }) : Promise.resolve([]),
    // RLS already limits staff to their own facility; the filter makes it explicit.
    db.from("order_balances").select("*").eq("facility_id", facilityId ?? "").gte("created_at", khDayStartISO(0)).order("created_at", { ascending: false }),
    sales
      ? db.from("order_balances").select("*").eq("facility_id", facilityId ?? "").in("payment_status", [...OPEN_STATUSES])
      : Promise.resolve({ data: [] }),
  ]);
  const today = (todayRes.data ?? []).map(toOrderBalance);
  const open = (openRes.data ?? []).map(toOrderBalance);
  const sold = today.filter((o) => o.status === "confirmed" || o.status === "delivered");
  const litres = sold.reduce((s, o) => s + o.litres, 0);
  const units = sold.reduce((s, o) => s + o.units, 0);
  const owed = sumByCurrency(open, (o) => o.currency, (o) => o.balance);

  const statusLabels = {
    unpaid: t("status.unpaid"),
    partial: t("status.partial"),
    paid: t("status.paid"),
    overdue: t("status.overdue"),
  };
  const tanksLink = FEATURES.tanks ? [{ href: "/staff/tanks", label: t("nav.tanks"), Icon: CylinderIcon, primary: false }] : [];
  const actions = sales
    ? [
        { href: "/staff/orders/new", label: t("nav.newOrder"), Icon: ClipboardPlusIcon, primary: true },
        { href: "/staff/payments/new", label: t("nav.recordPayment"), Icon: BanknoteIcon, primary: false },
        ...tanksLink,
      ]
    : FEATURES.stock
      ? [{ href: "/staff/movements/new", label: t("nav.recordMovement"), Icon: ShuffleIcon, primary: true }, ...tanksLink]
      : [];

  return (
    <>
      <PageHeader
        title={t("staff.greeting", { name: user.profile.full_name.split(" ")[0] })}
        subtitle={FEATURES.stock ? `${user.profile.facility?.name ?? ""} · ${formatLongDate()}` : formatLongDate()}
      />

      {actions.length ? (
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {actions.map(({ href, label, Icon, primary }) => (
          <Link
            key={href}
            href={href}
            className={
              primary
                ? "flex items-center gap-3 rounded-2xl bg-primary px-5 py-4 text-[16px] font-semibold text-primary-foreground hover:bg-primary/90"
                : "flex items-center gap-3 rounded-2xl border bg-card px-5 py-4 text-[16px] font-semibold hover:bg-muted/50"
            }
          >
            <Icon className="size-5" /> {label}
          </Link>
        ))}
      </div>
      ) : null}

      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        <StatCard tone="blue" label={t("staff.soldToday")} value={<StatValueLines lines={soldParts(litres, units)} />} />
        <StatCard label={t("staff.ordersToday")} value={today.length} />
        {sales ? (
          <StatCard
            tone={open.some((o) => o.paymentStatus === "overdue") ? "red" : "amber"}
            label={t("staff.openBalance")}
            value={<StatValueLines lines={moneyLines(owed)} />}
            caption={t("staff.openOrders", { count: open.length })}
          />
        ) : null}
      </div>

      {FEATURES.stock ? (
      <>
      <h2 className="mb-3 text-lg font-semibold">{FEATURES.tanks ? t("staff.myTanks") : t("staff.myStock")}</h2>
      <div className="mb-8">
        {FEATURES.tanks ? (
          <TankCards
            tanks={tanks}
            labels={{
              low: t("status.low"),
              active: t("status.active"),
              inactive: t("status.inactive"),
              general: t("tanks.general"),
              free: (qty) => t("tanks.free", { qty }),
            }}
          />
        ) : (
          <StockCards
            levels={stockByProduct(tanks)}
            locale={locale}
            labels={{ low: t("status.low"), general: t("tanks.general"), free: (qty) => t("tanks.free", { qty }) }}
          />
        )}
      </div>
      </>
      ) : null}

      <h2 className="mb-3 text-lg font-semibold">{t("staff.todaysOrders")}</h2>
      <div className="overflow-hidden rounded-2xl border bg-card">
        {today.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">{t("staff.noOrdersToday")}</p>
        ) : (
          <ul className="divide-y">
            {today.map((o) => {
              const body = (
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div className="min-w-0">
                    <p className="font-mono text-[13px] font-semibold">
                      {o.code} <span className="font-sans font-normal text-muted-foreground">· {formatTime(o.createdAt)}</span>
                    </p>
                    <p className="truncate text-sm">{o.customerName ?? "—"}</p>
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    <span className="num text-muted-foreground">
                      {o.litres ? formatQty(o.litres, "L") : formatQty(o.units, "unit")}
                    </span>
                    {sales ? <span className="num font-semibold">{formatMoney(o.total, o.currency)}</span> : null}
                    {sales && o.paymentStatus ? (
                      <PaymentStatusBadge status={o.paymentStatus} daysOverdue={o.daysOverdue} labels={statusLabels} />
                    ) : (
                      <OrderStatusBadge status={o.status} label={t(`status.${o.status}`)} />
                    )}
                  </div>
                </div>
              );
              return (
                <li key={o.id}>
                  {sales ? (
                    <Link href={`/staff/orders/${o.id}`} className="block hover:bg-muted/40">
                      {body}
                    </Link>
                  ) : (
                    body
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
