"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { createOrder } from "@/lib/actions/sales";
import { type Currency, formatLitres, formatMoney, formatQty, formatRate, formatUnitPrice, priceIn } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type OrderFormValues, orderFormSchema } from "@/lib/validation/sales";
import type { CustomerOption, FacilityOption, ProductOption, TankOption } from "./types";

type Output = z.output<typeof orderFormSchema>;

const toNumber = (v: string | undefined) => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export function OrderForm({
  customers,
  facilities,
  products,
  tanks,
  khrPerUsd = null,
  fixedFacilityId,
  detailBase,
}: {
  customers: CustomerOption[];
  facilities: FacilityOption[];
  products: ProductOption[];
  tanks: TankOption[];
  /** Riel per dollar for new orders; without it only products priced in the order's currency can be sold. */
  khrPerUsd?: number | null;
  fixedFacilityId?: string | null;
  /** Where to go after saving, e.g. "/admin/orders" -> /admin/orders/<id> */
  detailBase: string;
}) {
  const t = useTranslations("order");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<OrderFormValues, unknown, Output>({
    resolver: zodResolver(orderFormSchema),
    defaultValues: {
      customer_id: "",
      facility_id: fixedFacilityId ?? (facilities.length === 1 ? facilities[0].id : ""),
      currency: "KHR",
      discount: "",
      notes: "",
      lines: [{ product_id: "", tank_id: "", qty: "" }],
    },
  });
  const { fields, append, remove, replace } = useFieldArray({ control: form.control, name: "lines" });
  const currency = useWatch({ control: form.control, name: "currency" }) as Currency;
  const facilityId = useWatch({ control: form.control, name: "facility_id" });
  const lines = useWatch({ control: form.control, name: "lines" });
  const discount = useWatch({ control: form.control, name: "discount" });
  const errors = form.formState.errors;

  const productById = new Map(products.map((p) => [p.id, p]));
  // Every product in the order's currency: its own price, or converted at the
  // current rate exactly as the database will when it saves the line.
  const sellable = products.flatMap((p) => {
    const price = priceIn(p.price, p.currency, currency, khrPerUsd);
    return price === null ? [] : [{ ...p, orderPrice: price }];
  });
  const orderPrice = new Map(sellable.map((p) => [p.id, p.orderPrice]));

  const subtotal = (lines ?? []).reduce((sum, l) => {
    const price = orderPrice.get(l?.product_id ?? "");
    return price !== undefined ? sum + Math.round(toNumber(l?.qty) * price * 100) / 100 : sum;
  }, 0);
  const total = subtotal - toNumber(discount);

  function send(values: Output, confirm: boolean) {
    // Bulk lines need a tank; packaged lines must not have one.
    let ok = true;
    values.lines.forEach((l, i) => {
      const p = productById.get(l.product_id);
      if (p?.unit === "L" && !l.tank_id) {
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
        facility_id: values.facility_id,
        currency: values.currency,
        discount: values.discount,
        notes: values.notes || undefined,
        confirm,
        lines: values.lines.map((l) => ({
          product_id: l.product_id,
          tank_id: productById.get(l.product_id)?.unit === "L" ? l.tank_id : undefined,
          qty: l.qty,
        })),
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      router.push(`${detailBase}/${result.data?.id}`);
    });
  }

  return (
    <form className="grid gap-6" onSubmit={(e) => e.preventDefault()}>
      <section className="grid gap-4 rounded-2xl border bg-card p-6 md:grid-cols-3">
        <Field label={tc("customer")} error={errors.customer_id?.message}>
          <NativeSelect {...form.register("customer_id")} className="h-10">
            <option value="">{t("chooseCustomer")}</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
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
                  if (!khrPerUsd) replace([{ product_id: "", tank_id: "", qty: "" }]);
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
        <div className="flex items-center justify-between border-b px-6 py-4">
          <h2 className="font-semibold">{t("lines")}</h2>
          <p className="text-xs text-muted-foreground">{t("priceNote")}</p>
        </div>
        <div className="divide-y">
          {fields.map((field, i) => {
            const line = lines?.[i];
            const product = productById.get(line?.product_id ?? "");
            const price = product ? orderPrice.get(product.id) : undefined;
            const lineTanks = tanks.filter(
              (tk) =>
                tk.active &&
                tk.facilityId === facilityId &&
                (!product || tk.productId === null || tk.productId === product.id),
            );
            const tank = tanks.find((tk) => tk.id === line?.tank_id);
            const qty = toNumber(line?.qty);
            const over = tank !== undefined && qty > tank.volume;
            const lineErr = errors.lines?.[i];
            return (
              <div key={field.id} className="grid gap-3 px-6 py-4 md:grid-cols-[2fr_2fr_1fr_1fr_auto] md:items-start">
                <Field label={tc("product")} error={lineErr?.product_id?.message}>
                  <NativeSelect
                    {...form.register(`lines.${i}.product_id`, {
                      onChange: () => form.setValue(`lines.${i}.tank_id`, ""),
                    })}
                    className="h-10"
                  >
                    <option value="">{t("chooseProduct")}</option>
                    {sellable.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nameEn} · {formatUnitPrice(p.orderPrice, currency)}/{p.unit === "L" ? "L" : "unit"}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                {product?.unit === "unit" ? (
                  <div className="hidden md:block" />
                ) : (
                  <Field
                    label={t("tank")}
                    error={lineErr?.tank_id?.message ?? (over ? t("available", { qty: formatLitres(tank?.volume ?? 0) }) : undefined)}
                    hint={tank ? t("available", { qty: formatLitres(tank.volume) }) : undefined}
                  >
                    <NativeSelect {...form.register(`lines.${i}.tank_id`)} className="h-10" disabled={!product || !facilityId}>
                      <option value="">{facilityId ? t("chooseTank") : t("chooseFacility")}</option>
                      {lineTanks.map((tk) => (
                        <option key={tk.id} value={tk.id}>
                          {tk.code} · {tk.name} ({formatLitres(tk.volume)})
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                )}
                <Field label={product?.unit === "unit" ? tc("units") : tc("litres")} error={lineErr?.qty?.message}>
                  <Input {...form.register(`lines.${i}.qty`)} inputMode="decimal" placeholder="0" className="h-10" />
                </Field>
                <div className="grid gap-1.5">
                  <span className="text-[13px] font-medium">{t("lineTotal")}</span>
                  <div className="num flex h-10 items-center text-sm font-semibold">
                    {price !== undefined ? formatMoney(Math.round(qty * price * 100) / 100, currency) : "—"}
                  </div>
                  {product && price !== undefined && qty > 0 ? (
                    <span className="text-xs text-muted-foreground">
                      {formatQty(qty, product.unit)} × {formatUnitPrice(price, currency)}
                    </span>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="md:mt-6"
                  onClick={() => remove(i)}
                  disabled={fields.length === 1}
                  aria-label={t("removeLine")}
                >
                  <Trash2Icon />
                </Button>
              </div>
            );
          })}
        </div>
        <div className="border-t px-6 py-3">
          <Button type="button" variant="ghost" onClick={() => append({ product_id: "", tank_id: "", qty: "" })}>
            <PlusIcon /> {t("addLine")}
          </Button>
          {typeof errors.lines?.message === "string" ? <p className="text-xs text-destructive">{errors.lines.message}</p> : null}
        </div>
      </section>

      <section className="grid gap-6 md:grid-cols-[1fr_320px]">
        <div className="grid gap-4 rounded-2xl border bg-card p-6">
          <Field label={tc("notes")} optional error={errors.notes?.message}>
            <Textarea {...form.register("notes")} rows={3} />
          </Field>
        </div>
        <div className="grid gap-3 rounded-2xl border bg-card p-6">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">{tc("subtotal")}</span>
            <span className="num font-medium">{formatMoney(subtotal, currency)}</span>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <label htmlFor="discount" className="text-muted-foreground">
              {tc("discount")}
            </label>
            <Input id="discount" {...form.register("discount")} inputMode="decimal" placeholder="0" className="h-8 w-32 text-right" />
          </div>
          {errors.discount?.message ? <p className="text-xs text-destructive">{errors.discount.message}</p> : null}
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
