import { ArrowLeftIcon, MapPinIcon, PhoneIcon, PrinterIcon } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CustomerPhoto } from "@/components/forms/customer-photo";
import { OrderActions } from "@/components/forms/order-actions";
import { PaymentDialog, VoidPaymentButton } from "@/components/forms/payment-form";
import { MovementTypeBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/status-badges";
import { TableCard, TD, TH } from "@/components/table-card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FEATURES } from "@/lib/features";
import { formatDate, formatDateTime, formatLineQty, formatMoney, formatQty, formatRate, formatUnitPrice } from "@/lib/format";
import { mapHref } from "@/lib/maps";
import { conversionRate, type OrderBundle } from "@/lib/orders";
import { telHref } from "@/lib/phone";
import { cn } from "@/lib/utils";

/** Order page shared by /admin/orders/[id] and /staff/orders/[id]. */
export async function OrderDetail({
  bundle,
  basePath,
  backHref,
  canBackdate,
  canVoid,
  canCancelConfirmed,
}: {
  bundle: OrderBundle;
  /** Orders base path, e.g. /admin/orders or /staff/orders */
  basePath: string;
  backHref?: string;
  canBackdate: boolean;
  canVoid: boolean;
  canCancelConfirmed: boolean;
}) {
  const t = await getTranslations("order");
  const tc = await getTranslations("common");
  const ts = await getTranslations("status");
  const tp = await getTranslations("payment");
  const tcu = await getTranslations("customers");
  const { order, items, payments, movements, createdByName, customer } = bundle;
  const phones = [order.customerPhone, customer.phone2].filter((p): p is string => telHref(p) !== null);
  const map = mapHref(customer);
  const rate = conversionRate(bundle);
  const payable = (order.status === "confirmed" || order.status === "delivered") && order.balance > 0;
  const statusLabels = {
    unpaid: ts("unpaid"),
    partial: ts("partial"),
    paid: ts("paid"),
    overdue: ts("overdue"),
    overdueDays: ts("overdueDays", { days: order.daysOverdue }),
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <Link href={backHref ?? basePath} className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeftIcon className="size-4" /> {tc("back")}
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-mono text-[26px] font-bold tracking-tight">{order.code}</h1>
            <OrderStatusBadge status={order.status} label={ts(order.status)} />
            <PaymentStatusBadge status={order.paymentStatus} daysOverdue={order.daysOverdue} labels={statusLabels} />
          </div>
          <p className="mt-1.5 text-[15px] text-muted-foreground">
            {[order.customerName ?? "—", FEATURES.stock ? (order.facilityName ?? order.facilityCode) : null, formatDateTime(order.createdAt)]
              .filter(Boolean)
              .join(" · ")}
            {createdByName ? ` · ${t("createdBy")} ${createdByName}` : ""}
          </p>
          <CustomerPhoto customerId={order.customerId} photo={customer.photo} className="mt-3" />
          {phones.length || map ? (
            <p className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-sm" data-qa="customer-contact">
              {phones.map((phone) => (
                <a key={phone} href={telHref(phone) ?? undefined} className="inline-flex items-center gap-1.5 font-medium underline-offset-2 hover:underline">
                  <PhoneIcon className="size-4 text-muted-foreground" /> {phone}
                </a>
              ))}
              {map ? (
                <a href={map} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-medium underline-offset-2 hover:underline">
                  <MapPinIcon className="size-4 text-muted-foreground" /> {customer.address ?? tcu("map")}
                </a>
              ) : null}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <OrderActions orderId={order.id} code={order.code} status={order.status} canCancelConfirmed={canCancelConfirmed} />
          {payable ? (
            <PaymentDialog
              size="lg"
              variant="default"
              canBackdate={canBackdate}
              order={{ id: order.id, code: order.code, customerName: order.customerName ?? "", currency: order.currency, balance: order.balance }}
            />
          ) : null}
          {order.status !== "draft" ? (
            <Button variant="outline" size="lg" asChild>
              <Link href={`${basePath}/${order.id}/invoice`}>
                <PrinterIcon /> {t("receipt")}
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      {order.status === "draft" ? (
        <p className="rounded-xl border border-dashed bg-card px-4 py-3 text-sm text-muted-foreground">{t("draftHint")}</p>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <TableCard>
          <div className="border-b px-5 py-4 font-semibold">{t("items")}</div>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>{tc("product")}</TableHead>
                {FEATURES.tanks ? <TableHead className={TH}>{t("tank")}</TableHead> : null}
                <TableHead className={cn(TH, "text-right")}>{tc("quantity")}</TableHead>
                <TableHead className={cn(TH, "text-right")}>{t("unitPrice")}</TableHead>
                <TableHead className={cn(TH, "text-right")}>{t("lineTotal")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className={TD}>
                    <p className="font-medium">
                      {i.productName}
                      {i.isSample ? (
                        <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">{t("freeSample")}</span>
                      ) : null}
                    </p>
                    {i.productNameKm ? (
                      <p className="text-xs text-muted-foreground" lang="km">
                        {i.productNameKm}
                      </p>
                    ) : null}
                  </TableCell>
                  {FEATURES.tanks ? (
                    <TableCell className={cn(TD, "font-mono text-[13px] text-muted-foreground")}>{i.tankCode ?? "—"}</TableCell>
                  ) : null}
                  <TableCell className={cn(TD, "num text-right")}>{formatLineQty(i.qty, i.unit, i.packSize)}</TableCell>
                  <TableCell className={cn(TD, "num text-right")}>{formatUnitPrice(i.unitPrice, order.currency)}</TableCell>
                  <TableCell className={cn(TD, "num text-right font-medium")}>{formatMoney(i.lineTotal, order.currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>

        <div className="space-y-3 rounded-2xl border bg-card p-5 text-sm">
          {rate ? <Row label={t("exchangeRate")} value={formatRate(rate)} /> : null}
          <Row label={tc("subtotal")} value={formatMoney(order.subtotal, order.currency)} />
          {order.discount ? <Row label={tc("discount")} value={`−${formatMoney(order.discount, order.currency)}`} /> : null}
          <Row label={tc("total")} value={formatMoney(order.total, order.currency)} strong />
          <Row label={tc("paid")} value={formatMoney(order.paid, order.currency)} />
          <div className="border-t pt-3">
            <Row
              label={tc("balance")}
              value={formatMoney(order.balance, order.currency)}
              strong
              className={cn(order.paymentStatus === "overdue" && "text-red-600")}
            />
          </div>
          <Row label={t("dueDate")} value={formatDate(order.dueDate)} />
          {order.notes ? <p className="whitespace-pre-line rounded-lg bg-muted/60 p-3 text-muted-foreground">{order.notes}</p> : null}
        </div>
      </div>

      <TableCard>
        <div className="border-b px-5 py-4 font-semibold">{t("payments")}</div>
        {payments.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">{t("noPayments")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>{tc("date")}</TableHead>
                <TableHead className={TH}>{tc("method")}</TableHead>
                <TableHead className={TH}>{tc("reference")}</TableHead>
                <TableHead className={TH}>By</TableHead>
                <TableHead className={cn(TH, "text-right")}>{tc("amount")}</TableHead>
                <TableHead className={cn(TH, "text-right")} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {payments.map((p) => (
                <TableRow key={p.id} className={cn(p.voidedAt && "text-muted-foreground")}>
                  <TableCell className={TD}>{formatDateTime(p.paidAt)}</TableCell>
                  <TableCell className={TD}>{tp(`methods.${p.method}`)}</TableCell>
                  <TableCell className={cn(TD, "font-mono text-[13px]")}>{p.reference ?? "—"}</TableCell>
                  <TableCell className={TD}>{p.receivedBy ?? "—"}</TableCell>
                  <TableCell className={cn(TD, "num text-right font-medium", p.voidedAt && "line-through")}>
                    {formatMoney(p.amount, p.currency)}
                  </TableCell>
                  <TableCell className={cn(TD, "text-right")}>
                    {p.voidedAt ? (
                      <span className="text-xs">Voided: {p.voidReason}</span>
                    ) : canVoid ? (
                      <VoidPaymentButton paymentId={p.id} label={formatMoney(p.amount, p.currency)} />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>

      {FEATURES.stock && movements.length ? (
        <TableCard>
          <div className="border-b px-5 py-4 font-semibold">Stock movements</div>
          <div className="divide-y">
            {movements.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                <span className="flex items-center gap-3">
                  <MovementTypeBadge type={m.type as "IN" | "OUT"} />
                  <span className="font-mono text-[13px]">
                    {FEATURES.tanks ? (m.tank ?? "packaged stock") : (order.facilityCode ?? "")}
                  </span>
                </span>
                <span className="num">{formatQty(m.qty, m.unit)}</span>
                <span className="text-muted-foreground">{formatDateTime(m.createdAt)}</span>
              </div>
            ))}
          </div>
        </TableCard>
      ) : null}
    </div>
  );
}

function Row({ label, value, strong, className }: { label: string; value: string; strong?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", strong && "text-base font-bold", className)}>
      <span className={cn(!strong && "text-muted-foreground")}>{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}
