"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CheckIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { Field } from "@/components/field";
import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { createOrder, ownPrices } from "@/lib/actions/sales";
import { type Currency, formatDate, formatLitres, formatMoney, formatQty, formatRate, formatUnitPrice, priceIn } from "@/lib/format";
import { availableAt, biggestBox, boxPriceFor, isFuel, productName } from "@/lib/products";
import { cn } from "@/lib/utils";
import { type OrderFormValues, type OrderInput, orderFormSchema } from "@/lib/validation/sales";
import { CustomerCard } from "./customer-card";
import { CustomerDialog, type NewCustomer } from "./customer-dialog";
import { CustomerPicker } from "./customer-picker";
import type { CustomerRow, FacilityOption, Me, OwnPrice, ProductOption, Salesperson, StockOption, TankOption } from "./types";

type Output = z.output<typeof orderFormSchema>;
type Sellable = ProductOption & { orderPrice: number };
type Line = OrderFormValues["lines"][number];

const toNumber = (v: string | undefined) => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
/** 1 = single pieces, 24 = boxes of 24. */
const packOf = (l: Line | undefined) => Math.max(1, Number.parseInt(l?.pack_size || "1", 10) || 1);
const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * New order: pick or add the customer, tap products from the catalogue, say
 * how they are sold (single pieces or a box size), type how many. Prices
 * come from the catalogue (the database copies them). An owner or manager
 * types the price of a "price changes often" product; the owner may type her
 * own price for anything (Phase 8d), and what she typed for this customer last
 * time is filled in. Any line can be a free sample (price 0). Tapping a product
 * again adds another line of it (e.g. boxes plus a free bottle).
 *
 * Choosing a customer fills in their phone and place (CustomerCard).
 *
 * A box can get cheaper from a number of boxes (Phase 8b): equal boxes on
 * several lines count together and are saved as one line. A product sold in
 * boxes only starts on its biggest box and has single pieces only as samples.
 *
 * With stock hidden (FEATURES.stock off, Phase 7b) the screen asks for no
 * facility and shows no stock: the database fills in the facility. With
 * stock shown, the facility and stock figures return; then, with tanks
 * hidden, the server picks the tank for each litre line, and with tanks
 * shown each litre line asks for one.
 */
export function OrderForm({
  customers,
  facilities,
  products,
  tanks,
  stock,
  khrPerUsd = null,
  fixedFacilityId,
  detailBase,
  showStock,
  showTanks: tanksShown,
  canDiscount,
  ownPrice = false,
  people,
  me,
}: {
  customers: CustomerRow[];
  /** Used only with showStock. */
  facilities: FacilityOption[];
  products: ProductOption[];
  /** Used only with showStock. */
  tanks: TankOption[];
  /** Packaged stock per facility (litres come from the tanks). Used only with showStock. */
  stock: StockOption[];
  /** Riel per dollar for new orders; without it only products priced in the order's currency can be sold. */
  khrPerUsd?: number | null;
  fixedFacilityId?: string | null;
  /** Where to go after saving, e.g. "/admin/orders" -> /admin/orders/<id> */
  detailBase: string;
  /** Facility choice and stock figures (FEATURES.stock). */
  showStock: boolean;
  showTanks: boolean;
  /** Owner and manager only: discounts and the price of "price changes often" products (the database refuses both from anyone else). */
  canDiscount: boolean;
  /** The owner only: her own price on any product. */
  ownPrice?: boolean;
  /** Who can look after a new customer. */
  people: Salesperson[];
  /** The signed-in user: their customers are listed first. */
  me: Me;
}) {
  // Tank choices only ever appear together with the stock (FEATURES.stock and FEATURES.tanks).
  const showTanks = showStock && tanksShown;
  const t = useTranslations("order");
  const tc = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  /** The "+ New customer" form, with what was typed into the customer search. */
  const [adding, setAdding] = useState<NewCustomer | null>(null);
  /** The owner's own prices from her earlier orders for the chosen customer. */
  const [remembered, setRemembered] = useState<OwnPrice[]>([]);
  const askedFor = useRef("");

  const form = useForm<OrderFormValues, unknown, Output>({
    resolver: zodResolver(orderFormSchema),
    defaultValues: {
      customer_id: "",
      facility_id: fixedFacilityId ?? (facilities.length === 1 ? facilities[0].id : ""),
      currency: "USD", // her price list is in dollars (Zeph, 28 Dec 2026)
      discount: "",
      notes: "",
      lines: [],
    },
  });
  const { fields, append, remove, replace } = useFieldArray({ control: form.control, name: "lines" });
  const currency = useWatch({ control: form.control, name: "currency" }) as Currency;
  const customerId = useWatch({ control: form.control, name: "customer_id" });
  const facilityId = useWatch({ control: form.control, name: "facility_id" });
  const lines = useWatch({ control: form.control, name: "lines" });
  const discount = useWatch({ control: form.control, name: "discount" });
  const errors = form.formState.errors;

  // Every product in the order's currency: its own price, or converted at the
  // current rate exactly as the database will when it saves the line.
  // Fuels first, then other litre products, then pieces.
  const rank = (p: ProductOption) => (isFuel(p.category) ? 0 : p.unit === "L" ? 1 : 2);
  const sellable: Sellable[] = products
    .flatMap((p) => {
      const price = priceIn(p.price, p.currency, currency, khrPerUsd);
      return price === null ? [] : [{ ...p, orderPrice: price }];
    })
    .sort((a, b) => rank(a) - rank(b) || a.nameEn.localeCompare(b.nameEn));
  const byId = new Map(sellable.map((p) => [p.id, p]));
  const available = (p: ProductOption) => (showStock ? availableAt(p, facilityId, tanks, stock) : null);
  // With stock shown and tanks hidden, a litre product needs a tank for it at the facility (the server picks it).
  const stocked = (p: ProductOption) =>
    !showStock ||
    showTanks ||
    p.unit !== "L" ||
    !facilityId ||
    tanks.some((tk) => tk.active && tk.facilityId === facilityId && tk.productId === p.id);

  const inOrderCurrency = (p: ProductOption, price: number) => priceIn(price, p.currency, currency, khrPerUsd) ?? 0;
  const customer = customers.find((c) => c.id === customerId);

  /** Who types a price: the owner on any product, a manager on one whose price changes often. */
  const mayPrice = (p: ProductOption | undefined) => Boolean(p && (ownPrice || (canDiscount && p.priceVaries)));
  /** What the owner typed for this customer last time, for one product and box size, in the order's currency. */
  function lastPrice(prices: OwnPrice[], productId: string, packSize: number, to: Currency): { price: number; at: string } | null {
    const last = prices.find((r) => r.productId === productId && r.packSize === packSize);
    const price = last ? priceIn(last.price, last.currency, to, khrPerUsd) : null;
    return last && price ? { price: cents(price), at: last.at } : null;
  }
  /** Fills in her last price, or empties the box (the list price). Never for a price that changes often: that one is typed each time. */
  function fillPrice(i: number, prices: OwnPrice[], productId: string, packSize: number, to: Currency) {
    const last = byId.get(productId)?.priceVaries ? null : lastPrice(prices, productId, packSize, to);
    form.setValue(`lines.${i}.price`, last ? String(last.price) : "");
    form.setValue(`lines.${i}.remembered`, last !== null);
  }

  /** Another customer has other prices: what was filled in is replaced, what she typed herself on this order stays. */
  function chooseCustomer(id: string) {
    form.setValue("customer_id", id, { shouldValidate: true });
    if (!ownPrice || askedFor.current === id) return;
    askedFor.current = id;
    const apply = (prices: OwnPrice[]) => {
      setRemembered(prices);
      (form.getValues("lines") ?? []).forEach((l, i) => {
        if (l.remembered || !l.price) fillPrice(i, prices, l.product_id, packOf(l), form.getValues("currency") as Currency);
      });
    };
    apply([]);
    ownPrices(id)
      .then((prices) => {
        if (askedFor.current === id) apply(prices);
      })
      .catch(() => {}); // without them she types the price, as on a first order
  }

  /** List price of one pack in the order's currency when `boxes` boxes are bought at once, the way the database works it out. */
  function listPriceOf(p: Sellable, packSize: number, boxes: number): number {
    const box = packSize > 1 ? p.boxes.find((b) => b.bottles === packSize) : undefined;
    const price = box ? boxPriceFor(box, boxes) : null;
    return price === null ? p.orderPrice * packSize : inOrderCurrency(p, price);
  }

  /** The price typed on a line, if any. */
  const typedPriceOf = (l: Line) => (!l.is_sample && mayPrice(byId.get(l.product_id)) ? toNumber(l.price) || undefined : undefined);
  /** Boxes at the list price: their price follows how many there are, so equal ones count together (and are saved as one line). */
  const countsTogether = (l: Line) => packOf(l) > 1 && !l.is_sample && typedPriceOf(l) === undefined;

  const needle = query.trim().toLowerCase();
  const shown = (
    needle ? sellable.filter((p) => [p.nameEn, p.nameKm ?? "", p.sku, p.category].some((s) => s.toLowerCase().includes(needle))) : sellable
  ).sort((a, b) => Number(!stocked(a)) - Number(!stocked(b)));
  const linesOf = (productId: string) => (lines ?? []).filter((l) => l?.product_id === productId).length;

  /** The lines saved as one with line i, itself included. */
  const sameLines = (i: number): Line[] => {
    const l = lines?.[i];
    if (!l) return [];
    if (!countsTogether(l)) return [l];
    return lines.filter((x) => x?.product_id === l.product_id && packOf(x) === packOf(l) && countsTogether(x));
  };
  const qtyTogether = (i: number) => sameLines(i).reduce((sum, l) => sum + toNumber(l.qty), 0);
  /** What one pack of line i costs. */
  const linePrice = (i: number) => {
    const l = lines?.[i];
    const p = byId.get(l?.product_id ?? "");
    if (!l || !p || l.is_sample) return 0;
    return typedPriceOf(l) ?? listPriceOf(p, packOf(l), qtyTogether(i));
  };
  const lineTotal = (i: number) => cents(toNumber(lines?.[i]?.qty) * linePrice(i));
  // Equal boxes are added up first, like the one line they are saved as.
  const subtotal = (lines ?? []).reduce((sum, l, i) => (sameLines(i)[0] === l ? sum + cents(qtyTogether(i) * linePrice(i)) : sum), 0);
  const total = subtotal - (canDiscount ? toNumber(discount) : 0);

  /** How a new line of a product starts: single pieces, or its biggest box when it is sold in boxes only. */
  const firstPack = (p: ProductOption | undefined) => String((p?.boxesOnly && biggestBox(p.boxes)?.bottles) || 1);

  function pick(product: ProductOption) {
    const pack = firstPack(product);
    const last = ownPrice && !product.priceVaries ? lastPrice(remembered, product.id, Number(pack), currency) : null;
    append(
      { product_id: product.id, tank_id: "", qty: "", pack_size: pack, is_sample: false, price: last ? String(last.price) : "", remembered: last !== null },
      { focusName: `lines.${fields.length}.qty` },
    );
  }

  function send(values: Output, confirm: boolean) {
    let ok = true;
    if (showStock && !values.facility_id) {
      form.setError("facility_id", { message: t("chooseFacility") });
      ok = false;
    }
    values.lines.forEach((l, i) => {
      const p = byId.get(l.product_id);
      if (showTanks && p?.unit === "L" && !l.tank_id) {
        form.setError(`lines.${i}.tank_id`, { message: t("chooseTank") });
        ok = false;
      }
      if (p?.unit === "unit" && !Number.isInteger(l.qty)) {
        form.setError(`lines.${i}.qty`, { message: "Whole units only" });
        ok = false;
      }
    });
    if (!ok) return;

    const toSave: OrderInput["lines"] = [];
    for (const l of values.lines) {
      const p = byId.get(l.product_id);
      const line = {
        product_id: l.product_id,
        tank_id: showTanks && p?.unit === "L" ? l.tank_id : undefined,
        qty: l.qty,
        pack_size: p?.unit === "unit" ? l.pack_size : 1,
        is_sample: l.is_sample,
        price: mayPrice(p) && !l.is_sample ? l.price : undefined,
      };
      // Equal boxes at the list price become one line: the database allows one per box size, so its lower price sees them all.
      const same =
        line.pack_size > 1 && !line.is_sample && line.price === undefined
          ? toSave.find((s) => s.product_id === line.product_id && s.pack_size === line.pack_size && !s.is_sample && s.price === undefined)
          : undefined;
      if (same) same.qty += line.qty;
      else toSave.push(line);
    }

    startTransition(async () => {
      const result = await createOrder({
        customer_id: values.customer_id,
        facility_id: showStock ? values.facility_id : undefined,
        currency: values.currency,
        discount: canDiscount ? values.discount : 0,
        notes: values.notes || undefined,
        confirm,
        lines: toSave,
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      router.push(`${detailBase}/${result.data?.id}`);
    });
  }

  const perPiece = (p: ProductOption) => (p.unit === "L" ? t("perLitre") : t("perUnit"));

  return (
    <form className="grid gap-6" onSubmit={(e) => e.preventDefault()}>
      <section className={cn("grid gap-4 rounded-2xl border bg-card p-6", showStock ? "md:grid-cols-3" : "md:grid-cols-2")}>
        {/* min-w-0: a long customer name is cut short instead of making the page wider than a phone */}
        <Field label={tc("customer")} error={errors.customer_id?.message} className="min-w-0">
          <div className="flex min-w-0 gap-2">
            <CustomerPicker
              customers={customers}
              value={customerId}
              onChange={chooseCustomer}
              onAdd={setAdding}
              mineId={me.id}
              invalid={Boolean(errors.customer_id)}
              labels={{
                choose: t("chooseCustomer"),
                search: t("searchCustomers"),
                noMatch: t("noCustomerMatch"),
                mine: t("myCustomer"),
                shared: t("sharedCustomer"),
                add: (typed) => t("addCustomer", { typed }),
              }}
            />
            <CustomerDialog
              people={people}
              me={me}
              existing={customers}
              triggerLabel={
                <>
                  <PlusIcon /> {t("newCustomer")}
                </>
              }
              triggerVariant="outline"
              triggerSize="default"
              triggerClassName="h-10 shrink-0"
              start={adding ?? undefined}
              open={adding !== null}
              onOpenChange={(open) => setAdding(open ? {} : null)}
              onSaved={(id) => {
                chooseCustomer(id);
                router.refresh(); // brings the new customer into the list
              }}
            />
          </div>
          {customer ? <CustomerCard key={customer.id} customer={customer} people={people} me={me} existing={customers} onSaved={() => router.refresh()} /> : null}
        </Field>
        {showStock ? (
          <Field label={tc("facility")} error={errors.facility_id?.message}>
            {fixedFacilityId ? (
              <div className="flex h-10 items-center rounded-lg border bg-muted/50 px-3 text-sm">
                {facilities.find((f) => f.id === fixedFacilityId)?.name ?? "—"}
              </div>
            ) : (
              <NativeSelect
                {...form.register("facility_id", {
                  onChange: () => (form.getValues("lines") ?? []).forEach((_, i) => form.setValue(`lines.${i}.tank_id`, "")),
                })}
                className="h-10"
              >
                <option value="">{t("chooseFacility")}</option>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.code} · {f.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        ) : null}
        <Field label={t("currency")} hint={khrPerUsd ? t("convertedAt", { rate: formatRate(khrPerUsd) }) : t("onlyCurrency", { currency })}>
          <div className="grid h-10 grid-cols-2 gap-1 rounded-lg border bg-muted/40 p-1">
            {(["KHR", "USD"] as const).map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={currency === c}
                onClick={() => {
                  if (c === currency) return;
                  form.setValue("currency", c);
                  // With a rate every line stays sellable (it is re-priced); without one, start over.
                  if (!khrPerUsd) replace([]);
                  // A typed price was in the old currency: her last one for this customer in the new one, or empty.
                  (form.getValues("lines") ?? []).forEach((l, i) => fillPrice(i, remembered, l.product_id, packOf(l), c));
                }}
                className={cn(
                  "rounded-md text-sm font-semibold transition-colors",
                  currency === c ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {c === "KHR" ? "KHR ៛" : "USD $"}
              </button>
            ))}
          </div>
        </Field>
      </section>

      <section className="rounded-2xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-4">
          <div>
            <h2 className="font-semibold">{tc("product")}</h2>
            <p className="text-xs text-muted-foreground">{showStock && !facilityId ? t("chooseFacilityFirst") : t("pickHint")}</p>
          </div>
          <div className="relative w-full sm:w-72">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("searchProducts")}
              aria-label={t("searchProducts")}
              className="h-10 pl-9"
            />
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="px-6 py-8 text-center text-sm text-muted-foreground">{t("noMatch")}</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {shown.map((p) => {
              const qty = available(p);
              const added = linesOf(p.id);
              const here = stocked(p);
              const name = productName(p, locale);
              const bigBox = p.boxesOnly ? biggestBox(p.boxes) : undefined;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => pick(p)}
                  aria-pressed={added > 0}
                  data-sku={p.sku}
                  disabled={!here && !added}
                  className={cn(
                    "flex items-start gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
                    added > 0 && "border-primary bg-muted/40",
                  )}
                >
                  <span className="flex w-12 shrink-0 flex-col items-center gap-1.5">
                    <ProductThumb category={p.category} className="size-12" />
                    {/* under the picture, so it never covers the name (0.8L and 1L differ only at the end) */}
                    {added > 0 ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-foreground">
                        <CheckIcon className="size-3" aria-hidden />
                        <span className="sr-only">{t("added")}</span>
                        {added > 1 ? `×${added}` : null}
                      </span>
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-3 text-sm font-semibold" lang={name === p.nameKm ? "km" : undefined}>
                      {name}
                    </span>
                    <span className="num block text-sm">
                      {bigBox ? (
                        <>
                          <span className="text-muted-foreground">{t("boxOf", { n: bigBox.bottles })}:</span> {formatUnitPrice(listPriceOf(p, bigBox.bottles, 1), currency)}
                        </>
                      ) : (
                        <>
                          {formatUnitPrice(p.orderPrice, currency)} <span className="text-muted-foreground">{perPiece(p)}</span>
                        </>
                      )}
                    </span>
                    {p.boxes.length ? (
                      <span className="block text-xs text-muted-foreground">{t("boxSizes", { sizes: p.boxes.map((b) => b.bottles).join(" · ") })}</span>
                    ) : null}
                    {p.priceVaries ? <span className="block text-xs text-muted-foreground">{t("priceChanges")}</span> : null}
                    {!here ? (
                      <span className="block text-xs text-muted-foreground">{t("notStockedHere")}</span>
                    ) : qty !== null ? (
                      <span className={cn("block text-xs", qty > 0 ? "text-muted-foreground" : "font-medium text-destructive")}>
                        {qty > 0 ? t("inStock", { qty: formatQty(qty, p.unit) }) : t("outOfStock")}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-2xl border bg-card">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-6 py-4">
          <h2 className="font-semibold">{t("lines")}</h2>
          <p className="text-xs text-muted-foreground">{t("priceNote")}</p>
        </div>
        {fields.length === 0 ? (
          <p className="px-6 py-8 text-center text-sm text-muted-foreground">{t("pickHint")}</p>
        ) : (
          <div className="divide-y">
            {fields.map((field, i) => {
              const line = lines?.[i];
              const product = byId.get(line?.product_id ?? "");
              if (!product) return null;
              const packSize = packOf(line);
              const sample = Boolean(line?.is_sample);
              const typedPrice = mayPrice(product);
              const last = typedPrice && ownPrice ? lastPrice(remembered, product.id, packSize, currency) : null;
              const price = linePrice(i);
              const qty = toNumber(line?.qty);
              const boxes = qtyTogether(i);
              const listPrice = listPriceOf(product, packSize, boxes);
              const steps = sample || typedPriceOf(line) !== undefined ? [] : (product.boxes.find((b) => packSize > 1 && b.bottles === packSize)?.tiers ?? []);
              const reached = steps.filter((s) => s.from <= boxes).at(-1);
              const tank = showTanks ? tanks.find((tk) => tk.id === line?.tank_id) : undefined;
              const inStock = showTanks && product.unit === "L" ? (tank?.volume ?? null) : available(product);
              const over = inStock !== null && qty * packSize > inStock;
              const lineTanks = tanks.filter(
                (tk) => tk.active && tk.facilityId === facilityId && (tk.productId === null || tk.productId === product.id),
              );
              const lineErr = errors.lines?.[i];
              const name = productName(product, locale);
              const unitWord = product.unit === "L" ? tc("litres") : packSize > 1 ? t("boxes") : tc("units");
              return (
                <div key={field.id} className={cn("grid gap-3 px-6 py-4 md:items-start", sample && "bg-emerald-50/40")} data-line={product.sku}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <ProductThumb category={product.category} className="size-9" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold" lang={name === product.nameKm ? "km" : undefined}>
                          {name}
                        </p>
                        <p className="num text-xs text-muted-foreground">
                          {sample ? t("freeSample") : `${formatUnitPrice(listPrice, currency)} ${packSize > 1 ? t("boxOf", { n: packSize }) : perPiece(product)}`}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          {...form.register(`lines.${i}.is_sample`, {
                            // Boxes only: a sample is one bottle; back to boxes when it isn't one after all.
                            onChange: (e) => {
                              if (!product.boxesOnly) return;
                              const pack = e.target.checked ? "1" : firstPack(product);
                              form.setValue(`lines.${i}.pack_size`, pack);
                              fillPrice(i, remembered, product.id, Number(pack), currency);
                            },
                          })}
                          className="size-4 accent-emerald-600"
                        />
                        {t("freeSample")}
                      </label>
                      <Button type="button" variant="ghost" size="icon" onClick={() => remove(i)} aria-label={t("removeLine")}>
                        <Trash2Icon />
                      </Button>
                    </div>
                  </div>
                  <div className={cn("grid gap-3 sm:grid-cols-2", typedPrice || product.boxes.length || (showTanks && product.unit === "L") ? "md:grid-cols-4" : "md:grid-cols-3")}>
                    {showTanks && product.unit === "L" ? (
                      <Field label={t("tank")} error={lineErr?.tank_id?.message}>
                        <NativeSelect {...form.register(`lines.${i}.tank_id`)} className="h-10" disabled={!facilityId}>
                          <option value="">{facilityId ? t("chooseTank") : t("chooseFacility")}</option>
                          {lineTanks.map((tk) => (
                            <option key={tk.id} value={tk.id}>
                              {tk.code} · {tk.name} ({formatLitres(tk.volume)})
                            </option>
                          ))}
                        </NativeSelect>
                      </Field>
                    ) : null}
                    {product.unit === "unit" && product.boxes.length ? (
                      <Field label={t("pack")}>
                        {/* Controlled, so it follows the list when "Single pieces" comes and goes with the free sample tick. */}
                        <NativeSelect
                          name={`lines.${i}.pack_size`}
                          value={String(packSize)}
                          onChange={(e) => {
                            form.setValue(`lines.${i}.pack_size`, e.target.value);
                            fillPrice(i, remembered, product.id, Number(e.target.value), currency); // a price is for one box size
                          }}
                          className="h-10"
                        >
                          {product.boxesOnly && !sample ? null : <option value="1">{t("singles")}</option>}
                          {product.boxes.map((b) => (
                            <option key={b.bottles} value={String(b.bottles)}>
                              {t("boxOf", { n: b.bottles })}
                            </option>
                          ))}
                        </NativeSelect>
                      </Field>
                    ) : null}
                    <Field
                      label={unitWord}
                      error={
                        lineErr?.qty?.message ??
                        (!stocked(product) ? t("notStockedHere") : over ? t("onlyInStock", { qty: formatQty(inStock, product.unit) }) : undefined)
                      }
                      hint={!over && inStock !== null ? t("inStock", { qty: formatQty(inStock, product.unit) }) : undefined}
                    >
                      <Input {...form.register(`lines.${i}.qty`)} inputMode="decimal" placeholder="0" className="h-10" />
                    </Field>
                    {typedPrice ? (
                      <Field
                        label={product.priceVaries ? t("price") : t("yourPrice")}
                        optional={!product.priceVaries}
                        error={lineErr?.price?.message}
                        hint={
                          line?.remembered && last ? (
                            <span className="font-medium text-blue-700">{t("yourLastPrice", { date: formatDate(last.at) })}</span>
                          ) : (
                            [t("listPrice", { price: formatUnitPrice(listPrice, currency) }), last ? t("lastPrice", { price: formatUnitPrice(last.price, currency) }) : null]
                              .filter(Boolean)
                              .join(" · ")
                          )
                        }
                      >
                        <Input
                          {...form.register(`lines.${i}.price`, { onChange: () => form.setValue(`lines.${i}.remembered`, false) })}
                          inputMode="decimal"
                          placeholder={String(listPrice)}
                          className="h-10"
                          disabled={sample}
                        />
                      </Field>
                    ) : null}
                    <div className="grid content-start gap-1.5">
                      <span className="text-[13px] font-medium">{t("lineTotal")}</span>
                      <div className="num flex h-10 items-center text-sm font-semibold">{formatMoney(lineTotal(i), currency)}</div>
                      {qty > 0 && !sample ? (
                        <span className="text-xs text-muted-foreground">
                          {packSize > 1
                            ? `${qty} × ${t("boxOf", { n: packSize })} · ${formatQty(qty * packSize, "unit")}`
                            : `${formatQty(qty, product.unit)} × ${formatUnitPrice(price, currency)}`}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {steps.length ? (
                    <p className="num flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground" data-qa="box-steps">
                      {steps.map((s) => (
                        <span key={s.from} className={cn(s === reached && "font-semibold text-emerald-700")}>
                          {t("boxStep", { n: s.from, price: formatUnitPrice(inOrderCurrency(product, s.price), currency) })}
                        </span>
                      ))}
                      {boxes > qty ? <span>{t("boxesTogether", { n: boxes })}</span> : null}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
        {typeof errors.lines?.message === "string" ? (
          <p className="border-t px-6 py-3 text-xs font-medium text-destructive" role="alert">
            {errors.lines.message}
          </p>
        ) : null}
      </section>

      <section className="grid gap-6 md:grid-cols-[1fr_320px]">
        <div className="grid content-start gap-4 rounded-2xl border bg-card p-6">
          <Field label={tc("notes")} optional error={errors.notes?.message}>
            <Textarea {...form.register("notes")} rows={3} />
          </Field>
        </div>
        <div className="grid gap-3 rounded-2xl border bg-card p-6">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">{tc("subtotal")}</span>
            <span className="num font-medium">{formatMoney(subtotal, currency)}</span>
          </div>
          {canDiscount ? (
            <>
              <div className="flex items-center justify-between gap-3 text-sm">
                <label htmlFor="discount" className="text-muted-foreground">
                  {tc("discount")}
                </label>
                <Input id="discount" {...form.register("discount")} inputMode="decimal" placeholder="0" className="h-8 w-32 text-right" />
              </div>
              {errors.discount?.message ? <p className="text-xs text-destructive">{errors.discount.message}</p> : null}
            </>
          ) : null}
          <div className="flex justify-between border-t pt-3 text-base font-bold">
            <span>{tc("total")}</span>
            <span className="num" data-qa="order-total">
              {formatMoney(total, currency)}
            </span>
          </div>
          <Button type="button" className="h-10" disabled={pending} onClick={form.handleSubmit((v) => send(v, true))}>
            {pending ? tc("saving") : t("createConfirm")}
          </Button>
          <Button type="button" variant="outline" className="h-10" disabled={pending} onClick={form.handleSubmit((v) => send(v, false))}>
            {t("saveDraft")}
          </Button>
        </div>
      </section>
    </form>
  );
}
