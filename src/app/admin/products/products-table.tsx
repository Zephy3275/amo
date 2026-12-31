"use client";

import { ChevronRightIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { ProductArchiveButton, ProductDialog, type ProductRow } from "@/components/forms/catalog-dialogs";
import { Pill } from "@/components/status-badges";
import { EmptyState, TD, TH } from "@/components/table-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatLitres, formatMoney, formatPercent, formatQty } from "@/lib/format";
import { biggestBox } from "@/lib/products";
import { cn } from "@/lib/utils";

export type ProductTableRow = {
  product: ProductRow;
  updatedAt: string;
  stock: number;
  byFacility: { code: string; name: string; qty: number }[];
  cost: number | null;
  costCurrency: string | null;
};

function stockTone(stock: number, lowAt: number): { dot: string; label?: string } {
  if (stock <= 0) return { dot: "bg-red-500", label: "Out of stock" };
  if (stock <= lowAt) return { dot: "bg-amber-500", label: "Low" };
  return { dot: "bg-emerald-500" };
}

/** "boxes of 6 ($25.00), 12 ($50.00), 24 ($100.00, 21+ $96.00, 51+ $94.00)" */
function boxesText(p: ProductRow): string {
  const sizes = p.boxes.map((b) => {
    const prices = [...(b.price != null ? [formatMoney(b.price, p.currency)] : []), ...b.tiers.map((t) => `${t.from}+ ${formatMoney(t.price, p.currency)}`)];
    return prices.length ? `${b.bottles} (${prices.join(", ")})` : String(b.bottles);
  });
  return `boxes of ${sizes.join(", ")}`;
}

/** What one piece sells for: its price, or its share of the biggest box when it is sold in boxes only. */
function piecePrice(p: ProductRow): number {
  if (!p.boxesOnly) return p.price;
  const box = biggestBox(p.boxes);
  return box?.price ? box.price / box.bottles : 0;
}

export function ProductsTable({
  rows,
  categories,
  isOwner,
  showStock,
}: {
  rows: ProductTableRow[];
  categories: string[];
  isOwner: boolean;
  /** The Stock column and the per-facility breakdown (FEATURES.stock). */
  showStock: boolean;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (!rows.length) return <EmptyState title="No products match" hint="Try another search or category." />;
  const colSpan = isOwner ? 9 : 7;

  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {showStock ? <TableHead className={cn(TH, "w-10")} /> : null}
          <TableHead className={TH}>Product</TableHead>
          <TableHead className={TH}>Category</TableHead>
          <TableHead className={cn(TH, "text-right")}>Price</TableHead>
          {showStock ? <TableHead className={cn(TH, "text-right")}>Stock</TableHead> : null}
          {isOwner ? (
            <>
              <TableHead className={cn(TH, "text-right")}>Cost</TableHead>
              <TableHead className={cn(TH, "text-right")}>Margin</TableHead>
            </>
          ) : null}
          <TableHead className={cn(TH, "text-right")}>Updated</TableHead>
          <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => {
          const p = r.product;
          const tone = stockTone(r.stock, p.lowStockAt);
          const price = piecePrice(p);
          const margin = r.cost != null && r.costCurrency === p.currency && price > 0 ? (price - r.cost) / price : null;
          const expanded = showStock && !!open[p.id];
          return (
            <Fragment key={p.id}>
              <TableRow className={cn("group", !p.active && "opacity-55")}>
                {showStock ? (
                <TableCell className={cn(TD, "pr-0")}>
                  <button
                    type="button"
                    onClick={() => setOpen((o) => ({ ...o, [p.id]: !o[p.id] }))}
                    aria-expanded={expanded}
                    aria-label={`Stock by facility for ${p.nameEn}`}
                    className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted"
                  >
                    <ChevronRightIcon className={cn("size-4 transition-transform", expanded && "rotate-90")} />
                  </button>
                </TableCell>
                ) : null}
                <TableCell className={TD}>
                  <div className="flex items-center gap-3">
                    <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-sm font-semibold text-muted-foreground">
                      {p.nameEn.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[15px]">
                        {p.nameEn}
                        {!p.active ? <span className="ml-2 text-xs font-normal text-muted-foreground">(archived)</span> : null}
                      </p>
                      <p className="truncate text-[13px] text-muted-foreground" lang="km">
                        {p.nameKm ?? p.sku}
                      </p>
                      {p.packLitres || p.boxes.length || p.priceVaries ? (
                        <p className="text-xs whitespace-normal text-muted-foreground">
                          {[
                            p.packLitres ? `${formatLitres(p.packLitres)} each` : null,
                            p.boxes.length ? boxesText(p) : null,
                            p.priceVaries ? "price changes often" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </TableCell>
                <TableCell className={TD}>
                  <Pill tone="gray" dot={false} className="rounded-md font-medium">
                    {p.category}
                  </Pill>
                </TableCell>
                <TableCell className={cn(TD, "num text-right")}>
                  {p.boxesOnly ? (
                    <span className="text-muted-foreground">boxes only</span>
                  ) : (
                    <>
                      {formatMoney(p.price, p.currency)}
                      <span className="text-muted-foreground">/{p.unit === "L" ? "L" : "unit"}</span>
                    </>
                  )}
                </TableCell>
                {showStock ? (
                <TableCell className={cn(TD, "text-right")}>
                  <span className="inline-flex items-center gap-2">
                    <span className={cn("size-2 rounded-full", tone.dot)} aria-hidden />
                    <span className="num text-[15px]">{formatQty(r.stock, p.unit)}</span>
                  </span>
                  {tone.label ? <span className="block text-[11px] text-amber-700">{tone.label}</span> : null}
                </TableCell>
                ) : null}
                {isOwner ? (
                  <>
                    <TableCell className={cn(TD, "num text-right text-muted-foreground")}>
                      {r.cost != null && r.costCurrency ? formatMoney(r.cost, r.costCurrency as "KHR" | "USD") : "—"}
                    </TableCell>
                    <TableCell className={cn(TD, "num text-right font-medium")}>{margin != null ? formatPercent(margin) : "—"}</TableCell>
                  </>
                ) : null}
                <TableCell className={cn(TD, "text-right text-muted-foreground")}>{formatDate(r.updatedAt)}</TableCell>
                <TableCell className={cn(TD, "text-right")}>
                  <div className="flex justify-end opacity-70 transition-opacity group-hover:opacity-100">
                    <ProductDialog product={p} categories={categories} isOwner={isOwner} currentCost={r.cost} />
                    <ProductArchiveButton id={p.id} active={p.active} />
                  </div>
                </TableCell>
              </TableRow>
              {expanded ? (
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableCell colSpan={colSpan} className="px-16 py-3">
                    {r.byFacility.length ? (
                      <div className="flex flex-wrap gap-6 text-sm">
                        {r.byFacility.map((f) => (
                          <div key={f.code}>
                            <p className="text-xs text-muted-foreground">
                              {f.code} · {f.name}
                            </p>
                            <p className="num font-medium">{formatQty(f.qty, p.unit)}</p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">No stock recorded yet.</p>
                    )}
                  </TableCell>
                </TableRow>
              ) : null}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}
