import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { PrintButton } from "@/components/print-button";
import { BRAND } from "@/lib/brand";
import { FEATURES } from "@/lib/features";
import { formatDate, formatDateTime, formatLineQty, formatMoney, formatRate, formatUnitPrice, PAYMENT_METHOD_LABELS } from "@/lib/format";
import { conversionRate, type OrderBundle } from "@/lib/orders";
import { isNameless } from "@/lib/phone";

/**
 * Printable invoice / receipt (plain invoice; VAT fields come later per
 * PLAN.md §10). Bilingual headings for Cambodian customers.
 */
export function Invoice({ bundle, backHref }: { bundle: OrderBundle; backHref: string }) {
  const { order, items } = bundle;
  const rate = conversionRate(bundle);
  const payments = bundle.payments.filter((p) => !p.voidedAt);
  const paidInFull = order.balance <= 0;

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-5 flex items-center justify-between print:hidden">
        <Link href={backHref} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon className="size-4" /> Back to order
        </Link>
        <PrintButton label="Print / save as PDF" />
      </div>

      <article className="rounded-2xl border bg-white p-10 print:rounded-none print:border-0 print:p-0">
        <header className="flex items-start justify-between gap-6 border-b pb-6">
          <div className="flex items-center gap-3">
            <div className="grid size-12 place-items-center rounded-full bg-neutral-900 text-sm font-bold text-white">{BRAND.short}</div>
            <div>
              <p className="text-lg font-bold">{BRAND.legalName}</p>
              {FEATURES.stock ? <p className="text-xs text-neutral-500">{order.facilityName ?? order.facilityCode}</p> : null}
            </div>
          </div>
          <div className="text-right">
            <p className="text-xl font-bold tracking-tight">
              <span lang="km">{paidInFull ? "បង្កាន់ដៃ" : "វិក្កយបត្រ"}</span> / {paidInFull ? "RECEIPT" : "INVOICE"}
            </p>
            <p className="font-mono text-sm">{order.code}</p>
            <p className="text-xs text-neutral-500">Date: {formatDate(order.confirmedAt ?? order.createdAt)}</p>
            {order.dueDate ? <p className="text-xs text-neutral-500">Due: {formatDate(order.dueDate)}</p> : null}
          </div>
        </header>

        <section className="grid grid-cols-2 gap-6 py-6 text-sm">
          <div>
            <p className="text-xs uppercase tracking-wider text-neutral-500">
              <span lang="km">អតិថិជន</span> / Bill to
            </p>
            <p className="mt-1 font-semibold">{order.customerName ?? "—"}</p>
            {order.customerPhone && !isNameless({ name: order.customerName, phone: order.customerPhone }) ? <p className="text-neutral-600">{order.customerPhone}</p> : null}
          </div>
          <div className="text-right">
            <p className="text-xs uppercase tracking-wider text-neutral-500">Currency</p>
            <p className="mt-1 font-semibold">{order.currency === "KHR" ? "Khmer riel (៛)" : "US dollar ($)"}</p>
          </div>
        </section>

        <table className="w-full text-sm">
          <thead>
            <tr className="border-y text-left text-xs uppercase tracking-wider text-neutral-500">
              <th className="py-2.5 font-semibold">Item</th>
              <th className="py-2.5 text-right font-semibold">Qty</th>
              <th className="py-2.5 text-right font-semibold">Unit price</th>
              <th className="py-2.5 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b">
                <td className="py-3">
                  <p className="font-medium">{i.productName}</p>
                  {i.productNameKm ? (
                    <p className="text-xs text-neutral-500" lang="km">
                      {i.productNameKm}
                    </p>
                  ) : null}
                  {i.isSample ? (
                    <p className="text-xs font-semibold text-emerald-700">
                      <span lang="km">គំរូឥតគិតថ្លៃ</span> / Free sample
                    </p>
                  ) : null}
                </td>
                <td className="num py-3 text-right">{formatLineQty(i.qty, i.unit, i.packSize)}</td>
                <td className="num py-3 text-right">{formatUnitPrice(i.unitPrice, order.currency)}</td>
                <td className="num py-3 text-right font-medium">{formatMoney(i.lineTotal, order.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="ml-auto mt-5 w-72 space-y-1.5 text-sm">
          {rate ? <Line label="Exchange rate" value={formatRate(rate)} muted /> : null}
          <Line label="Subtotal" value={formatMoney(order.subtotal, order.currency)} />
          {order.discount ? <Line label="Discount" value={`−${formatMoney(order.discount, order.currency)}`} /> : null}
          <Line label="Total" value={formatMoney(order.total, order.currency)} strong />
          {payments.map((p) => (
            <Line
              key={p.id}
              label={`Paid ${formatDateTime(p.paidAt)} · ${PAYMENT_METHOD_LABELS[p.method]}`}
              value={`−${formatMoney(p.amount, p.currency)}`}
              muted
            />
          ))}
          <div className="border-t pt-1.5">
            <Line label="Balance due" value={formatMoney(order.balance, order.currency)} strong />
          </div>
        </section>

        <footer className="mt-12 grid grid-cols-2 gap-10 text-xs text-neutral-500">
          <div className="border-t pt-2">Customer signature</div>
          <div className="border-t pt-2 text-right">For {BRAND.legalName}</div>
        </footer>
      </article>
    </div>
  );
}

function Line({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "text-base font-bold" : ""} ${muted ? "text-xs text-neutral-500" : ""}`}>
      <span>{label}</span>
      <span className="num whitespace-nowrap">{value}</span>
    </div>
  );
}
