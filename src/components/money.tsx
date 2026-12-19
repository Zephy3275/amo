import { type Currency, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export function MoneyText({
  amount,
  currency,
  className,
}: {
  amount: number | null | undefined;
  currency: Currency | null | undefined;
  className?: string;
}) {
  return <span className={cn("num whitespace-nowrap", className)}>{formatMoney(amount, currency)}</span>;
}

/** Totals per currency, one per line. KHR and USD are never added together. */
export function MoneyByCurrency({
  totals,
  className,
  empty = "—",
}: {
  totals: Partial<Record<Currency, number>>;
  className?: string;
  empty?: string;
}) {
  const entries = (["KHR", "USD"] as const).filter((c) => (totals[c] ?? 0) !== 0);
  if (!entries.length) return <span className={className}>{empty}</span>;
  return (
    <span className={cn("flex flex-col", className)}>
      {entries.map((c) => (
        <span key={c} className="num whitespace-nowrap">
          {formatMoney(totals[c] ?? 0, c)}
        </span>
      ))}
    </span>
  );
}

export function sumByCurrency<T>(rows: T[], currency: (r: T) => Currency | null | undefined, amount: (r: T) => number | null | undefined) {
  const out: Partial<Record<Currency, number>> = {};
  for (const r of rows) {
    const c = currency(r);
    if (!c) continue;
    out[c] = (out[c] ?? 0) + Number(amount(r) ?? 0);
  }
  return out;
}

export function moneyLines(totals: Partial<Record<Currency, number>>, emptyCurrency: Currency = "KHR"): string[] {
  const lines = (["KHR", "USD"] as const).filter((c) => (totals[c] ?? 0) !== 0).map((c) => formatMoney(totals[c] ?? 0, c));
  return lines.length ? lines : [formatMoney(0, emptyCurrency)];
}
