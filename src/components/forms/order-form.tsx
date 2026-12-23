"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CheckIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { Field } from "@/components/field";
import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { createOrder } from "@/lib/actions/sales";
import { type Currency, formatLitres, formatMoney, formatQty, formatRate, formatUnitPrice, priceIn } from "@/lib/format";
import { availableAt, isFuel, productName } from "@/lib/products";
import { cn } from "@/lib/utils";
import { type OrderFormValues, orderFormSchema } from "@/lib/validation/sales";
import { CustomerDialog } from "./catalog-dialogs";
import { CustomerPicker } from "./customer-picker";
import type { CustomerOption, FacilityOption, ProductOption, StockOption, TankOption } from "./types";

type Output = z.output<typeof orderFormSchema>;
type Sellable = ProductOption & { orderPrice: number };

const toNumber = (v: string | undefined) => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/**
 * New order: pick or add the customer, tap products from the catalogue, say
 * how they are sold (single pieces or a box size), type how many. Prices
 * come from the catalogue (the database copies them); only an owner or
 * manager types a price, and only for a "price changes often" product. Any
 * line can be a free sample (price 0). Tapping a product again adds another
 * line of it (e.g. boxes plus a free bottle).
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
  salespeople,
  userId,
}: {
  customers: CustomerOption[];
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
  /** Owner and manager only: discounts and typed prices (the database refuses both from anyone else). */
  canDiscount: boolean;
  /** Owner and manager: who can look after a new customer. */
  salespeople?: { id: string; name: string }[];
  /** The signed-in user: their customers are listed first. */
  userId?: string | null;
}) {
  // Tank choices only ever appear together with the stock (FEATURES.stock and FEATURES.tanks).
  const showTanks = showStock && tanksShown;
  const t = useTranslations("order");
  const tc = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState("");

  const form = useForm<OrderFormValues, unknown, Output>({
    resolver: zodResolver(orderFormSchema),
    defaultValues: {
      customer_id: "",
      facility_id: fixedFacilityId ?? (facilities.length === 1 ? facilities[0].id : ""),
      currency: "KHR",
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

  /** Price of one pack in the order's currency, the way the database works it out. */
  function packPrice(p: Sellable, packSize: number, typed: number | undefined, sample: boolean): number {
    if (sample) return 0;
    if (typed && p.priceVaries && canDiscount) return typed;
    if (packSize > 1) {
      const box = p.boxes.find((b) => b.bottles === packSize);
      const boxPrice = box?.price != null ? priceIn(box.price, p.currency, currency, khrPerUsd) : null;
      if (boxPrice !== null) return boxPrice;
      return p.orderPrice * packSize;
    }
    return p.orderPrice;
  }

  const needle = query.trim().toLowerCase();
  const shown = (
    needle ? sellable.filter((p) => [p.nameEn, p.nameKm ?? "", p.sku, p.category].some((s) => s.toLowerCase().includes(needle))) : sellable
  ).sort((a, b) => Number(!stocked(a)) - Number(!stocked(b)));
  const linesOf = (productId: string) => (lines ?? []).filter((l) => l?.product_id === productId).length;

  const lineTotal = (i: number) => {
    const l = lines?.[i];
    const p = byId.get(l?.product_id ?? "");
    if (!l || !p) return 0;
    const price = packPrice(p, Math.max(1, Number.parseInt(l.pack_size || "1", 10) || 1), toNumber(l.price) || undefined, Boolean(l.is_sample));
    return Math.round(toNumber(l.qty) * price * 100) / 100;
  };
  const subtotal = (lines ?? []).reduce((sum, _, i) => sum + lineTotal(i), 0);
  const total = subtotal - (canDiscount ? toNumber(discount) : 0);

  function pick(productId: string) {
    append(
      { product_id: productId, tank_id: "", qty: "", pack_size: "1", is_sample: false, price: "" },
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

    startTransition(async () => {
      const result = await createOrder({
        customer_id: values.customer_id,
        facility_id: showStock ? values.facility_id : undefined,
        currency: values.currency,
        discount: canDiscount ? values.discount : 0,
        notes: values.notes || undefined,
        confirm,
        lines: values.lines.map((l) => {
          const p = byId.get(l.product_id);
          return {
            product_id: l.product_id,
            tank_id: showTanks && p?.unit === "L" ? l.tank_id : undefined,
            qty: l.qty,
            pack_size: p?.unit === "unit" ? l.pack_size : 1,
            is_sample: l.is_sample,
            price: canDiscount && p?.priceVaries && !l.is_sample ? l.price : undefined,
          };
        }),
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
        <Field label={tc("customer")} error={errors.customer_id?.message}>
          <div className="flex gap-2">
            <CustomerPicker
              customers={customers}
              value={customerId}
              onChange={(id) => form.setValue("customer_id", id, { shouldValidate: true })}
              mineId={userId}
              invalid={Boolean(errors.customer_id)}
              labels={{ choose: t("chooseCustomer"), search: t("searchCustomers"), noMatch: t("noCustomerMatch"), mine: t("myCustomer") }}
            />
            <CustomerDialog
              salespeople={salespeople}
              existing={customers}
              triggerLabel={
                <>
                  <PlusIcon /> {t("newCustomer")}
                </>
              }
              triggerVariant="outline"
              triggerSize="default"
              triggerClassName="h-10 shrink-0"
              onSaved={(id) => {
                form.setValue("customer_id", id, { shouldValidate: true });
                router.refresh(); // brings the new customer into the list
              }}
            />
          </div>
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
                  // A typed price was in the old currency: clear it.
                  (form.getValues("lines") ?? []).forEach((_, i) => form.setValue(`lines.${i}.price`, ""));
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
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => pick(p.id)}
                  aria-pressed={added > 0}
                  data-sku={p.sku}
                  disabled={!here && !added}
                  className={cn(
                    "relative flex items-start gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
                    added > 0 && "border-primary bg-muted/40",
                  )}
                >
                  <ProductThumb category={p.category} className="size-12" />
                  <span className="min-w-0 flex-1">
                    {/* room for the "Added" badge, so it never covers the name */}
                    <span className={cn("line-clamp-2 text-sm font-semibold", added > 0 && "pr-16")} lang={name === p.nameKm ? "km" : undefined}>
                      {name}
                    </span>
                    <span className="num block text-sm">
                      {formatUnitPrice(p.orderPrice, currency)} <span className="text-muted-foreground">{perPiece(p)}</span>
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
                  {added > 0 ? (
                    <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                      <CheckIcon className="size-3" /> {t("added")}
                      {added > 1 ? ` ×${added}` : ""}
                    </span>
                  ) : null}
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
              const packSize = Math.max(1, Number.parseInt(line?.pack_size || "1", 10) || 1);
              const sample = Boolean(line?.is_sample);
              const typedPrice = canDiscount && product.priceVaries;
              const price = packPrice(product, packSize, toNumber(line?.price) || undefined, sample);
              const listPrice = packPrice(product, packSize, undefined, false);
              const qty = toNumber(line?.qty);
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
                        <input type="checkbox" {...form.register(`lines.${i}.is_sample`)} className="size-4 accent-emerald-600" />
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
                        <NativeSelect {...form.register(`lines.${i}.pack_size`)} className="h-10">
                          <option value="1">{t("singles")}</option>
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
                      <Field label={t("price")} error={lineErr?.price?.message} hint={t("listPrice", { price: formatUnitPrice(listPrice, currency) })}>
                        <Input
                          {...form.register(`lines.${i}.price`)}
                          inputMode="decimal"
                          placeholder={String(listPrice)}
                          className="h-10"
                          disabled={sample}
                        />
                      </Field>
                    ) : null}
                    <div className="grid gap-1.5">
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
            <span className="num">{formatMoney(total, currency)}</span>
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
