"use client";

import { PlusIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { recordMovement } from "@/lib/actions/stock";
import { formatLitres, formatQty } from "@/lib/format";
import { availableAt, isFuel, productName } from "@/lib/products";
import { cn } from "@/lib/utils";
import type { FacilityOption, ProductOption, StockOption, TankOption } from "./types";
import { useServerAction } from "./use-server-action";

type MoveType = "IN" | "OUT" | "TRANSFER" | "ADJUSTMENT";
const TYPES: MoveType[] = ["IN", "OUT", "TRANSFER", "ADJUSTMENT"];

/**
 * One form for all four movement types. The database checks the result:
 * a tank can never go below zero or above its capacity. With tanks hidden
 * (FEATURES.tanks) it asks for facilities instead and the server picks the
 * tanks; with tanks shown, it asks for the tanks.
 */
export function MovementForm({
  products,
  tanks,
  stock,
  facilities,
  fixedFacilityId,
  showTanks,
  onDone,
  className,
}: {
  products: ProductOption[];
  tanks: TankOption[];
  /** Packaged stock per facility (litres come from the tanks). */
  stock: StockOption[];
  facilities: FacilityOption[];
  fixedFacilityId?: string | null;
  showTanks: boolean;
  onDone?: () => void;
  className?: string;
}) {
  const t = useTranslations("movement");
  const tc = useTranslations("common");
  const locale = useLocale();
  const [type, setType] = useState<MoveType>("IN");
  const [productId, setProductId] = useState("");
  const [direction, setDirection] = useState<"gain" | "loss">("gain");
  const [tankId, setTankId] = useState("");
  const [toTankId, setToTankId] = useState("");
  const [facilityId, setFacilityId] = useState(fixedFacilityId ?? "");
  const [toFacilityId, setToFacilityId] = useState("");
  const [formKey, setFormKey] = useState(0);

  const product = products.find((p) => p.id === productId);
  // Fuels first (most of the business), then other litre products, then packaged.
  const rank = (p: ProductOption) => (isFuel(p.category) ? 0 : p.unit === "L" ? 1 : 2);
  const sorted = [...products].sort((a, b) => rank(a) - rank(b) || a.nameEn.localeCompare(b.nameEn));
  const packaged = product?.unit === "unit";
  const effectiveType: MoveType = packaged && (type === "TRANSFER" || type === "ADJUSTMENT") ? "IN" : type;

  const { pending, onSubmit, fieldError } = useServerAction(recordMovement, {
    onSuccess: () => {
      setTankId("");
      setToTankId("");
      setToFacilityId("");
      setFormKey((k) => k + 1);
      onDone?.();
    },
  });

  // Tanks that can hold this product (dedicated to it, or "General").
  const fits = (tk: TankOption) => !product || tk.productId === null || tk.productId === product.id;
  const ownTanks = useMemo(
    () => tanks.filter((tk) => fits(tk) && (!fixedFacilityId || tk.facilityId === fixedFacilityId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tanks, product?.id, fixedFacilityId],
  );
  const anyTanks = useMemo(
    () => tanks.filter((tk) => fits(tk) && tk.active && tk.id !== tankId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tanks, product?.id, tankId],
  );

  const mainLabel =
    effectiveType === "IN" || (effectiveType === "ADJUSTMENT" && direction === "gain")
      ? t("toTank")
      : effectiveType === "TRANSFER"
        ? t("fromTank")
        : t("tank");

  const tankLabel = (tk: TankOption) =>
    `${tk.code} · ${tk.name} — ${formatLitres(tk.volume)} / ${formatLitres(tk.capacity)}`;
  const facilityName = (id: string) => facilities.find((f) => f.id === id)?.code ?? "";
  const here = !showTanks && product ? availableAt(product, facilityId, tanks, stock) : null;

  const directionField = (
    <Field label={t("direction")} error={fieldError("direction")}>
      <div className="grid grid-cols-2 gap-2">
        {(["gain", "loss"] as const).map((d) => (
          <label
            key={d}
            className={cn(
              "flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium",
              direction === d ? "border-primary bg-muted" : "bg-white",
            )}
          >
            <input type="radio" name="direction" value={d} checked={direction === d} onChange={() => setDirection(d)} className="accent-neutral-900" />
            {t(d)}
          </label>
        ))}
      </div>
    </Field>
  );

  return (
    <form onSubmit={onSubmit} className={cn("grid gap-4", className)} key={formKey}>
      <input type="hidden" name="type" value={effectiveType} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label={tc("type")}>
        {TYPES.map((mt) => {
          const disabled = packaged && (mt === "TRANSFER" || mt === "ADJUSTMENT");
          return (
            <button
              key={mt}
              type="button"
              role="radio"
              aria-checked={effectiveType === mt}
              disabled={disabled}
              onClick={() => setType(mt)}
              className={cn(
                "rounded-lg border px-3 py-2 text-sm font-semibold tracking-wide transition-colors disabled:opacity-40",
                effectiveType === mt ? "border-primary bg-primary text-primary-foreground" : "bg-white hover:bg-muted",
              )}
            >
              {t(`types.${mt}`)}
            </button>
          );
        })}
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">{showTanks ? t(`help.${effectiveType}`) : t(`helpStock.${effectiveType}`)}</p>

      <Field label={tc("product")} error={fieldError("product_id")}>
        <NativeSelect
          name="product_id"
          value={productId}
          onChange={(e) => {
            setProductId(e.target.value);
            setTankId("");
            setToTankId("");
          }}
          required
        >
          <option value="">—</option>
          {sorted.map((p) => (
            <option key={p.id} value={p.id} data-sku={p.sku}>
              {productName(p, locale)} ({p.unit === "L" ? "L" : tc("units").toLowerCase()})
            </option>
          ))}
        </NativeSelect>
      </Field>

      {showTanks ? (
        packaged ? (
          fixedFacilityId ? (
            <input type="hidden" name="facility_id" value={fixedFacilityId} />
          ) : (
            <Field label={t("packagedFacility")} error={fieldError("facility_id")}>
              <NativeSelect name="facility_id" defaultValue="" required>
                <option value="">—</option>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.code} · {f.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )
        ) : (
          <>
            {effectiveType === "ADJUSTMENT" ? directionField : null}
            <Field label={mainLabel} error={fieldError("tank_id")}>
              <NativeSelect name="tank_id" value={tankId} onChange={(e) => setTankId(e.target.value)} required disabled={!product}>
                <option value="">—</option>
                {ownTanks.map((tk) => (
                  <option key={tk.id} value={tk.id} disabled={!tk.active && (effectiveType === "IN" || direction === "gain")}>
                    {tankLabel(tk)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {effectiveType === "TRANSFER" ? (
              <Field label={t("toTank")} error={fieldError("to_tank_id")}>
                <NativeSelect name="to_tank_id" value={toTankId} onChange={(e) => setToTankId(e.target.value)} required disabled={!tankId}>
                  <option value="">—</option>
                  {anyTanks.map((tk) => (
                    <option key={tk.id} value={tk.id}>
                      {facilityName(tk.facilityId)} · {tankLabel(tk)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            ) : null}
          </>
        )
      ) : (
        <>
          <Field label={effectiveType === "TRANSFER" ? t("fromFacility") : tc("facility")} error={fieldError("facility_id")}>
            {fixedFacilityId ? (
              <>
                <input type="hidden" name="facility_id" value={fixedFacilityId} />
                <div className="flex h-10 items-center rounded-lg border bg-muted/50 px-3 text-sm">
                  {facilities.find((f) => f.id === fixedFacilityId)?.name ?? "—"}
                </div>
              </>
            ) : (
              <NativeSelect name="facility_id" value={facilityId} onChange={(e) => setFacilityId(e.target.value)} required>
                <option value="">—</option>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.code} · {f.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          {effectiveType === "TRANSFER" ? (
            <Field label={t("toFacility")} error={fieldError("to_facility_id")}>
              <NativeSelect name="to_facility_id" value={toFacilityId} onChange={(e) => setToFacilityId(e.target.value)} required>
                <option value="">—</option>
                {facilities
                  .filter((f) => f.id !== facilityId)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.code} · {f.name}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
          ) : null}
          {effectiveType === "ADJUSTMENT" ? directionField : null}
        </>
      )}

      <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
        <Field
          label={`${tc("quantity")} (${packaged ? tc("units").toLowerCase() : "L"})`}
          error={fieldError("qty")}
          hint={here !== null && product ? t("inStockHere", { qty: formatQty(here, product.unit) }) : undefined}
        >
          <Input name="qty" inputMode="decimal" required placeholder="0" />
        </Field>
        <Field label={tc("reason")} optional={effectiveType !== "ADJUSTMENT"} error={fieldError("reason")}>
          <Input name="reason" placeholder={t("reasonHint")} required={effectiveType === "ADJUSTMENT"} />
        </Field>
      </div>

      <Button type="submit" disabled={pending} className="h-10">
        {pending ? tc("saving") : t("submit")}
      </Button>
    </form>
  );
}

export function MovementDialog(props: Omit<React.ComponentProps<typeof MovementForm>, "onDone">) {
  const t = useTranslations("movement");
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="lg">
          <PlusIcon /> {t("title")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("subtitle")}</DialogDescription>
        </DialogHeader>
        <MovementForm {...props} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
