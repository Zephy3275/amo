import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon } from "lucide-react";
import Link from "next/link";
import { MarkPaidDialog, PayRateDialog, VoidPayDialog } from "@/components/forms/pay-dialogs";
import { MoneyByCurrency, moneyLines, sumByCurrency } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { StatCard, StatValueLines } from "@/components/stat-card";
import { Pill } from "@/components/status-badges";
import { EmptyState, TableCard, TD, TH } from "@/components/table-card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { param } from "@/lib/data";
import { createClient } from "@/lib/db/server";
import { addMonths, formatBoxes, formatDate, formatMoney, formatMonth, formatNumber, khMonth } from "@/lib/format";
import { boxSteps, fetchPayMonth, fetchPayOrders, fetchPayRates, type PayNumbers, type PayOrder, type PayPerson, type PayRate, rateIn, rateParts, ratesAfter, type VoidedPay } from "@/lib/pay";
import { cn } from "@/lib/utils";

export const metadata = { title: "Sales pay" };

const boxesOf = (n: PayNumbers) => n.ownBoxes + n.sharedBoxes;
const owes = (n: PayNumbers) => n.pay.USD > 0 || n.pay.KHR > 0;
const totalPay = (rows: PayNumbers[]) => ({ KHR: rows.reduce((s, r) => s + r.pay.KHR, 0), USD: rows.reduce((s, r) => s + r.pay.USD, 0) });
/** "$37.50", "$37.50 + ៛2,204". */
const payText = (pay: PayNumbers["pay"]) => moneyLines(pay, "USD").join(" + ");
/** How the dollars add up: "200 × $3.00 + 35 × $2.00 + $4.10 of sales". */
function sumText(n: PayNumbers): string {
  const steps = boxSteps(n);
  const ofSales = Math.round((n.pay.USD - steps.reduce((s, x) => s + x.boxes * x.usd, 0)) * 100) / 100;
  return [...steps.map((s) => `${formatNumber(s.boxes)} × ${formatMoney(s.usd, "USD")}`), ofSales > 0 ? `${formatMoney(ofSales, "USD")} of sales` : null].filter(Boolean).join(" + ");
}
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
/** The usual rate in words. */
const usualText = (r: PayRate) => rateParts({ ...r, usdPerBox: r.usdPerBox ?? 0, ownPercent: r.ownPercent ?? 0, sharedPercent: r.sharedPercent ?? 0 }).join(" + ");

/** Whether the orders add up to something else now than what was paid. */
function changedSince(p: PayPerson): boolean {
  const saved = p.paid;
  if (!saved) return false;
  const numbers = (n: PayNumbers) => [n.ownBoxes, n.sharedBoxes, n.own.KHR, n.own.USD, n.shared.KHR, n.shared.USD];
  const now = numbers(p);
  return numbers(saved).some((n, i) => n !== now[i]);
}

// OWNER ONLY (Phase 8c): what each salesperson sold in a month and what she
// owes them. The database works it out and answers nobody else (sales_pay()).
export default async function SalesPayPage(props: PageProps<"/admin/pay">) {
  await requireRole("owner");
  const sp = await props.searchParams;
  const now = khMonth();
  const asked = param(sp.month);
  const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(asked) && asked <= now ? asked : now;
  const personId = param(sp.person);

  const db = await createClient();
  const before = addMonths(month, -1);
  const [sheet, rates, last] = await Promise.all([
    fetchPayMonth(db, month),
    fetchPayRates(db),
    // She pays after a month ends, when the page already opens on the next one.
    month === now ? fetchPayMonth(db, before) : Promise.resolve(null),
  ]);
  const chosen = [...sheet.people, ...sheet.unpaid].find((p) => p.id === personId);
  const orders = chosen ? await fetchPayOrders(db, month, chosen.id) : [];

  const href = (m: string, person?: string) => `/admin/pay?month=${m}${person ? `&person=${person}#orders` : ""}`;
  const boxes = sheet.people.reduce((s, p) => s + boxesOf(p), 0);
  const due = sheet.people.filter((p) => !p.paid && owes(p));
  const paid = sheet.people.flatMap((p) => (p.paid ? [p.paid] : []));
  const lastDue = last?.people.filter((p) => !p.paid && owes(p)) ?? [];

  const usual = rateIn(rates, null, month);
  const nextUsual = ratesAfter(rates, null, month);
  const noRate = sheet.people.every((p) => !p.usdPerBox && !p.usdAfter && !p.ownPercent && !p.sharedPercent);
  // A new rate can start two months back (or in the month on the screen) to three months ahead.
  const months: string[] = [];
  for (let m = month < addMonths(now, -2) ? month : addMonths(now, -2); m <= addMonths(now, 3); m = addMonths(m, 1)) months.push(m);

  return (
    <>
      <PageHeader
        title="Sales pay"
        subtitle="What each salesperson sold in a month, and what you owe them. Only you can see this page."
        actions={
          <>
            <Button variant="outline" size="lg" asChild>
              <Link href={`/api/export/sales-pay?month=${month}`} prefetch={false}>
                <DownloadIcon /> Download for Excel
              </Link>
            </Button>
            <nav className="flex items-center gap-1" aria-label="Month">
              <Button variant="outline" size="icon-lg" asChild>
                <Link href={href(before)} aria-label="Month before">
                  <ChevronLeftIcon />
                </Link>
              </Button>
              <span className="min-w-40 text-center text-[15px] font-semibold" data-qa="pay-month">
                {formatMonth(month)}
              </span>
              {month < now ? (
                <Button variant="outline" size="icon-lg" asChild>
                  <Link href={href(addMonths(month, 1))} aria-label="Month after">
                    <ChevronRightIcon />
                  </Link>
                </Button>
              ) : (
                <Button variant="outline" size="icon-lg" disabled aria-label="Month after">
                  <ChevronRightIcon />
                </Button>
              )}
            </nav>
          </>
        }
      />

      {lastDue.length ? (
        <Notice>
          <b>{formatMonth(before)} isn&apos;t paid yet:</b> {lastDue.map((p) => `${p.name} ${payText(p.pay)}`).join(", ")}.{" "}
          <Link href={href(before)} className="font-medium underline underline-offset-2">
            Open {formatMonth(before)}
          </Link>
        </Notice>
      ) : null}

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard
          tone={due.length ? "amber" : "gray"}
          label="Still to pay"
          value={<StatValueLines lines={moneyLines(totalPay(due), "USD")} />}
          caption={due.length ? people(due.length) : paid.length ? "everyone is paid" : "nothing to pay"}
        />
        <StatCard tone="blue" label="Boxes sold" value={formatBoxes(boxes)} caption="by all salespeople together" />
        <StatCard tone="green" label="Paid" value={<StatValueLines lines={moneyLines(totalPay(paid), "USD")} />} caption={people(paid.length)} />
      </div>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-sm" data-qa="usual-rate">
        <div className="min-w-0">
          <span className="font-medium">Usual rate </span>
          {usual ? (
            <>
              <span className="num font-semibold">{usualText(usual)}</span>
              <span className="text-muted-foreground"> · since {formatMonth(usual.from)}</span>
            </>
          ) : (
            <span className="text-amber-700">not set for {formatMonth(month)}</span>
          )}
          {nextUsual.map((r) => (
            <p key={r.from} className="num text-muted-foreground">
              From {formatMonth(r.from)}: {usualText(r)}
            </p>
          ))}
          {noRate ? <p className="text-xs text-muted-foreground">Without a rate nobody is owed anything.</p> : null}
        </div>
        <PayRateDialog current={usual} usual={usual} months={months} month={month} />
      </div>

      <TableCard>
        {sheet.people.length + sheet.unpaid.length === 0 ? (
          <EmptyState title="No salespeople yet" hint="Add them on the Users page." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Salesperson</TableHead>
                <TableHead className={cn(TH, "text-right")}>Own customers</TableHead>
                <TableHead className={cn(TH, "text-right")}>Shared, their part</TableHead>
                <TableHead className={TH}>Rate</TableHead>
                <TableHead className={cn(TH, "text-right")}>To pay</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sheet.people.map((p) => {
                const shown = p.paid ?? p; // a paid month shows the numbers it was paid by
                const mine = rateIn(rates, p.id, month);
                const hasOwn = mine !== null && (mine.usdPerBox !== null || mine.firstBoxes !== null || mine.ownPercent !== null || mine.sharedPercent !== null);
                const left = Math.round((boxesOf(shown) - shown.fullBoxes) * 1000) / 1000;
                const next = ratesAfter(rates, p.id, month)[0];
                return (
                  <TableRow key={p.id} data-person={p.name} className={cn(p.id === chosen?.id && "bg-muted/40")}>
                    <TableCell className={TD}>
                      <p className="text-[15px] font-medium">
                        {p.name}
                        {p.active ? null : <span className="ml-2 text-xs font-normal text-muted-foreground">(left)</span>}
                      </p>
                      <OrdersLink count={p.orders} href={href(month, p.id)} />
                      {/* On a phone the last columns are off the screen: say here what it comes to. */}
                      {owes(shown) ? (
                        <p className="num mt-1 text-sm font-semibold md:hidden">
                          {p.paid ? "Paid" : "To pay"} {payText(shown.pay)}
                        </p>
                      ) : null}
                    </TableCell>
                    <Sold boxes={shown.ownBoxes} sales={shown.own} />
                    <Sold boxes={shown.sharedBoxes} sales={shown.shared} />
                    <TableCell className={cn(TD, "min-w-40 whitespace-normal")}>
                      {rateParts(shown).map((part) => (
                        <p key={part} className="num">
                          {part}
                        </p>
                      ))}
                      {hasOwn && !p.paid ? <p className="text-xs text-muted-foreground">own rate</p> : null}
                      {next ? <p className="text-xs text-muted-foreground">new rate from {formatMonth(next.from)}</p> : null}
                    </TableCell>
                    <TableCell className={cn(TD, "text-right")}>
                      <span className="text-base font-bold">{owes(shown) ? <MoneyByCurrency totals={shown.pay} className="items-end" /> : "—"}</span>
                      {/* wraps, so "Mark as paid" stays on the screen of a laptop */}
                      {owes(shown) ? <p className="num ml-auto max-w-36 text-xs whitespace-normal text-muted-foreground">{sumText(shown)}</p> : null}
                      {left > 0 ? <p className="num ml-auto max-w-36 text-xs whitespace-normal text-muted-foreground">{left} of a box left over</p> : null}
                      {p.paid ? (
                        <Pill tone="green" className="mt-1">
                          Paid {formatDate(p.paid.at)}
                        </Pill>
                      ) : null}
                      {changedSince(p) ? (
                        <p className="ml-auto max-w-44 text-xs whitespace-normal text-amber-700">
                          The orders changed since you paid{boxesOf(p) !== boxesOf(shown) ? `: now ${formatBoxes(boxesOf(p))}` : ""}.
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className={cn(TD, "text-right")}>
                      <div className="flex items-center justify-end gap-1">
                        <PayRateDialog person={{ id: p.id, name: p.name }} current={mine} usual={usual} months={months} month={p.paid ? addMonths(month, 1) : month} />
                        {p.paid ? (
                          <VoidPayDialog statementId={p.paid.id} name={p.name} month={month} />
                        ) : owes(p) ? (
                          <MarkPaidDialog person={p} month={month} running={month === now} />
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {sheet.unpaid.map((p) => (
                <TableRow key={`${p.id}-unpaid`} data-person={`${p.name} (not paid)`} className="text-muted-foreground">
                  <TableCell className={TD}>
                    <p className="text-[15px]">{p.name}</p>
                    <OrdersLink count={p.orders} href={href(month, p.id)} />
                  </TableCell>
                  <Sold boxes={p.ownBoxes} sales={p.own} />
                  <Sold boxes={p.sharedBoxes} sales={p.shared} />
                  <TableCell className={cn(TD, "whitespace-normal")} colSpan={3}>
                    Sold as owner or manager: paid to nobody
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>

      {sheet.skipped.length ? (
        <p className="mt-4 rounded-xl border border-dashed bg-card px-4 py-3 text-sm text-muted-foreground" data-qa="pay-skipped">
          <span className="font-medium text-foreground">Not counted as boxes: </span>
          {sheet.skipped.map((s) => `${s.name} (${formatNumber(s.pieces)} sold)`).join(", ")}. To count one, edit it on the{" "}
          <Link href="/admin/products" className="underline underline-offset-2">
            Products page
          </Link>{" "}
          and say how many pieces make one box.
        </p>
      ) : null}
      <p className="mt-4 text-xs text-muted-foreground">
        Every order counts in the month it was confirmed, also when the customer hasn&apos;t paid yet. Cancelled orders, drafts and free samples don&apos;t.
        One box is 24 bottles: smaller boxes and single bottles add up over the month, and only full boxes are paid. Orders of a shared customer are split evenly.
      </p>

      {chosen ? <Orders name={chosen.name} month={month} orders={orders} voided={sheet.voided.filter((v) => v.personId === chosen.id)} closeHref={href(month)} /> : null}
    </>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{children}</p>;
}

/** Boxes with the sales under them. */
function Sold({ boxes, sales }: { boxes: number; sales: PayNumbers["own"] }) {
  return (
    <TableCell className={cn(TD, "num text-right")}>
      <p className="text-[15px]">{boxes ? formatBoxes(boxes) : "—"}</p>
      <MoneyByCurrency totals={sales} empty="" className="items-end text-xs text-muted-foreground" />
    </TableCell>
  );
}

function OrdersLink({ count, href }: { count: number; href: string }) {
  if (!count) return <p className="text-xs text-muted-foreground">no orders</p>;
  return (
    <Link href={href} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
      {count} {count === 1 ? "order" : "orders"}
    </Link>
  );
}

/** The orders behind one person's row, to check by hand. Shared ones show that person's part. */
function Orders({ name, month, orders, voided, closeHref }: { name: string; month: string; orders: PayOrder[]; voided: VoidedPay[]; closeHref: string }) {
  return (
    <TableCard className="mt-6 scroll-mt-20">
      <div id="orders" className="flex items-baseline justify-between gap-3 border-b px-5 py-4">
        <h2 className="font-semibold">
          {name} · orders in {formatMonth(month)}
        </h2>
        <Link href={closeHref} scroll={false} className="text-sm text-muted-foreground underline-offset-2 hover:underline">
          Close
        </Link>
      </div>
      {orders.length === 0 ? (
        <EmptyState title="No orders" className="py-8" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className={TH}>Confirmed</TableHead>
              <TableHead className={TH}>Order</TableHead>
              <TableHead className={TH}>Customer</TableHead>
              <TableHead className={TH}>Counts for</TableHead>
              <TableHead className={cn(TH, "text-right")}>Boxes</TableHead>
              <TableHead className={cn(TH, "text-right")}>Sales</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((o) => (
              <TableRow key={o.id}>
                <TableCell className={TD}>{formatDate(o.confirmedAt)}</TableCell>
                <TableCell className={TD}>
                  <Link href={`/admin/orders/${o.id}`} className="font-mono text-[13px] font-semibold hover:underline">
                    {o.code}
                  </Link>
                </TableCell>
                <TableCell className={cn(TD, "max-w-60 truncate")}>{o.customer}</TableCell>
                <TableCell className={cn(TD, "text-muted-foreground")}>
                  {o.people > 1 ? `${o.people} people, their part` : "them alone"}
                  {o.earns ? "" : " · not paid"}
                </TableCell>
                <TableCell className={cn(TD, "num text-right")}>{o.boxes ? formatBoxes(o.boxes) : "—"}</TableCell>
                <TableCell className={cn(TD, "num text-right")}>{formatMoney(o.sales, o.currency)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className={TD} colSpan={4}>
                Total
              </TableCell>
              <TableCell className={cn(TD, "num text-right")}>{formatBoxes(orders.reduce((s, o) => s + o.boxes, 0))}</TableCell>
              <TableCell className={cn(TD, "text-right")}>
                <MoneyByCurrency totals={sumByCurrency(orders, (o) => o.currency, (o) => o.sales)} className="items-end" />
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      )}
      {voided.map((v) => (
        <p key={v.id} className="border-t px-5 py-3 text-sm text-muted-foreground">
          <span className="num line-through">{payText(v.pay)}</span> marked as paid on {formatDate(v.paidAt)}. Voided: {v.reason}
        </p>
      ))}
    </TableCard>
  );
}
