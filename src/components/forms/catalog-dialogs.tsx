"use client";

import { ArchiveIcon, ArchiveRestoreIcon, ArrowLeftRightIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { saveCustomer, saveFacility, saveProduct, saveTank, setExchangeRate, setProductActive } from "@/lib/actions/catalog";
import { FEATURES } from "@/lib/features";
import { type Currency, CUSTOMER_TYPE_LABELS, FACILITY_TYPE_LABELS, type ProductUnit } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CheckboxField, FormDialog } from "./form-dialog";
import type { BoxOption, FacilityOption } from "./types";
import { useActionRunner } from "./use-server-action";

// ---------------------------------------------------------------- facility
export type FacilityRow = { id: string; code: string; name: string; type: string; location: string | null; active: boolean };

export function FacilityDialog({ facility }: { facility?: FacilityRow }) {
  return (
    <FormDialog
      title={facility ? `Edit ${facility.code}` : "Add facility"}
      triggerLabel={facility ? <PencilIcon /> : <><PlusIcon /> Add Facility</>}
      triggerVariant={facility ? "ghost" : "default"}
      triggerAriaLabel={facility ? "Edit facility" : undefined}
      triggerSize={facility ? "icon-sm" : "lg"}
      action={saveFacility}
    >
      {(err) => (
        <>
          {facility ? <input type="hidden" name="id" value={facility.id} /> : null}
          <div className="grid grid-cols-3 gap-3">
            <Field label="Code" error={err("code")} className="col-span-1">
              <Input name="code" defaultValue={facility?.code} placeholder="PP-REF" required />
            </Field>
            <Field label="Name" error={err("name")} className="col-span-2">
              <Input name="name" defaultValue={facility?.name} placeholder="Phnom Penh Refinery" required />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type" error={err("type")}>
              <NativeSelect name="type" defaultValue={facility?.type ?? "storage"}>
                {Object.entries(FACILITY_TYPE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Location" optional error={err("location")}>
              <Input name="location" defaultValue={facility?.location ?? ""} placeholder="Phnom Penh" />
            </Field>
          </div>
          <CheckboxField name="active" label="Active" defaultChecked={facility?.active ?? true} />
        </>
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------- exchange rate
export function ExchangeRateDialog({ current }: { current: number | null }) {
  return (
    <FormDialog
      title="Set the exchange rate"
      description="Riel per US dollar, used to sell a product in the other currency on orders created from now on. Orders already made keep the rate they were made with."
      triggerLabel={<><ArrowLeftRightIcon /> {current ? "Change rate" : "Set rate"}</>}
      triggerVariant="outline"
      triggerSize="sm"
      action={setExchangeRate}
      submitLabel="Save rate"
    >
      {(err) => (
        <>
          <Field label="Riel per $1" error={err("khr_per_usd")}>
            <Input name="khr_per_usd" inputMode="decimal" defaultValue={current ?? ""} placeholder="4100" required />
          </Field>
          <Field label="Note" optional error={err("note")}>
            <Input name="note" placeholder="e.g. NBC official rate, 14 Dec" />
          </Field>
        </>
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------- product
export type ProductRow = {
  id: string;
  sku: string;
  nameEn: string;
  nameKm: string | null;
  category: string;
  unit: ProductUnit;
  price: number;
  currency: Currency;
  lowStockAt: number;
  active: boolean;
  /** Litres in one piece (null: not given). */
  packLitres: number | null;
  /** "Price changes often": typed on each order by an owner or manager. */
  priceVaries: boolean;
  /** No price for a single piece: sold in its boxes only. */
  boxesOnly: boolean;
  /** Active box sizes, with an optional box price and lower prices, in the product's currency. */
  boxes: BoxOption[];
};

type BoxRow = { bottles: string; price: string; tiers: { from: string; price: string }[] };

/** A typed number; text that isn't one is sent as it is, so the server says what is wrong instead of dropping it. */
const typedNumber = (s: string) => {
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : s;
};
const typedPrice = (s: string) => (s.trim() === "" ? null : typedNumber(s));

/** Box sizes as rows (bottles, box price), each with its lower prices from a number of boxes; sent as one JSON field. */
function BoxSizesField({ initial, needPrice, error }: { initial: BoxOption[]; needPrice: boolean; error?: string }) {
  const [rows, setRows] = useState<BoxRow[]>(() =>
    initial.map((b) => ({
      bottles: String(b.bottles),
      price: b.price == null ? "" : String(b.price),
      tiers: b.tiers.map((t) => ({ from: String(t.from), price: String(t.price) })),
    })),
  );
  const json = JSON.stringify(
    rows
      .filter((r) => r.bottles.trim() !== "")
      .map((r) => ({
        bottles: typedNumber(r.bottles),
        price: typedPrice(r.price),
        tiers: r.tiers.filter((t) => t.from.trim() !== "" || t.price.trim() !== "").map((t) => ({ from: typedPrice(t.from), price: typedPrice(t.price) })),
      })),
  );
  const change = (i: number, patch: (row: BoxRow) => BoxRow) => setRows((all) => all.map((r, j) => (j === i ? patch(r) : r)));
  const changeTier = (i: number, k: number, patch: Partial<BoxRow["tiers"][number]>) =>
    change(i, (r) => ({ ...r, tiers: r.tiers.map((t, j) => (j === k ? { ...t, ...patch } : t)) }));
  return (
    <Field
      label="Boxes"
      optional={!needPrice}
      error={error}
      hint={
        needPrice
          ? "Bottles in each box and its price. A lower price counts for every box, from the number of boxes you give."
          : "Pieces only. Bottles in each box; leave the box price empty to charge its bottles at the bottle price."
      }
    >
      <input type="hidden" name="boxes" value={json} />
      <div className="grid gap-3">
        {rows.map((r, i) => (
          <div key={i} className="grid gap-2" data-box={r.bottles}>
            <div className="flex items-center gap-2">
              <Input aria-label="Bottles per box" inputMode="numeric" value={r.bottles} onChange={(e) => change(i, (b) => ({ ...b, bottles: e.target.value }))} placeholder="24" className="w-20" />
              <span className="shrink-0 text-sm text-muted-foreground">bottles · box price</span>
              <Input
                aria-label="Box price"
                inputMode="decimal"
                value={r.price}
                onChange={(e) => change(i, (b) => ({ ...b, price: e.target.value }))}
                placeholder={needPrice ? "100.00" : "optional"}
                className="w-28"
              />
              <Button type="button" variant="ghost" size="icon-sm" onClick={() => setRows((all) => all.filter((_, j) => j !== i))} aria-label="Remove this box size">
                <Trash2Icon />
              </Button>
            </div>
            {r.tiers.map((t, k) => (
              <div key={k} className="flex items-center gap-2 pl-6">
                <span className="shrink-0 text-sm text-muted-foreground">from</span>
                <Input aria-label="From how many boxes" inputMode="numeric" value={t.from} onChange={(e) => changeTier(i, k, { from: e.target.value })} placeholder="21" className="w-16" />
                <span className="shrink-0 text-sm text-muted-foreground">boxes, each</span>
                <Input aria-label="Lower box price" inputMode="decimal" value={t.price} onChange={(e) => changeTier(i, k, { price: e.target.value })} placeholder="96.00" className="w-28" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => change(i, (b) => ({ ...b, tiers: b.tiers.filter((_, j) => j !== k) }))}
                  aria-label="Remove this lower price"
                >
                  <Trash2Icon />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ml-4 justify-self-start text-muted-foreground"
              onClick={() => change(i, (b) => ({ ...b, tiers: [...b.tiers, { from: "", price: "" }] }))}
            >
              <PlusIcon /> Add a lower price for more boxes
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() => setRows((all) => [...all, { bottles: "", price: "", tiers: [] }])}
        >
          <PlusIcon /> Add a box size
        </Button>
      </div>
    </Field>
  );
}

/**
 * How a product is sold and priced: by the piece or litre, its price, and its
 * boxes. "Sold in boxes only" takes the single price away. A component of its
 * own, so it starts from the saved product each time the dialog opens.
 */
function PriceFields({ product, err }: { product?: ProductRow; err: (name: string) => string | undefined }) {
  const [boxesOnly, setBoxesOnly] = useState(product?.boxesOnly ?? false);
  return (
    <>
      <div className={cn("grid grid-cols-2 gap-3", FEATURES.stock ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
        <Field label="Sold by" error={err("unit")}>
          {/* By the piece is the normal case (22 Dec 2026: AMO sells nothing by the litre). */}
          <NativeSelect name="unit" defaultValue={product?.unit ?? "unit"}>
            <option value="unit">Piece</option>
            <option value="L">Litre (bulk)</option>
          </NativeSelect>
        </Field>
        <Field label="Currency" error={err("currency")}>
          <NativeSelect name="currency" defaultValue={product?.currency ?? "USD"}>
            <option value="KHR">KHR ៛</option>
            <option value="USD">USD $</option>
          </NativeSelect>
        </Field>
        {boxesOnly ? (
          <input type="hidden" name="sell_price" value="0" />
        ) : (
          <Field label="Selling price" error={err("sell_price")}>
            <Input name="sell_price" inputMode="decimal" defaultValue={product && !product.boxesOnly ? product.price : ""} required />
          </Field>
        )}
        {FEATURES.stock ? (
          <Field label="Low stock at" error={err("low_stock_at")}>
            <Input name="low_stock_at" inputMode="decimal" defaultValue={product?.lowStockAt ?? 0} required />
          </Field>
        ) : null}
      </div>
      {/* Kept as it is while stock is hidden (FEATURES.stock). */}
      {FEATURES.stock ? null : <input type="hidden" name="low_stock_at" value={product?.lowStockAt ?? 0} />}
      <CheckboxField
        name="boxes_only"
        label="Sold in boxes only (no single bottles)"
        checked={boxesOnly}
        onChange={setBoxesOnly}
        hint="One bottle can still be given as a free sample"
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Litres in one piece" optional error={err("pack_litres")} hint="e.g. 0.8 for a 0.8 L bottle, 200 for a barrel">
          <Input name="pack_litres" inputMode="decimal" defaultValue={product?.packLitres ?? ""} />
        </Field>
        <div className="sm:pt-7">
          <CheckboxField
            name="price_varies"
            label="Price changes often"
            defaultChecked={product?.priceVaries ?? false}
            hint="e.g. barrels: an owner or manager types the price on each order"
          />
        </div>
      </div>
      <BoxSizesField initial={product?.boxes ?? []} needPrice={boxesOnly} error={err("boxes")} />
    </>
  );
}

export function ProductDialog({
  product,
  categories,
  isOwner,
  currentCost,
}: {
  product?: ProductRow;
  categories: string[];
  isOwner: boolean;
  currentCost?: number | null;
}) {
  return (
    <FormDialog
      title={product ? `Edit ${product.nameEn}` : "Add product"}
      triggerLabel={product ? <PencilIcon /> : <><PlusIcon /> Add Product</>}
      triggerVariant={product ? "ghost" : "default"}
      triggerAriaLabel={product ? "Edit product" : undefined}
      triggerSize={product ? "icon-sm" : "lg"}
      action={saveProduct}
      className="sm:max-w-xl"
    >
      {(err) => (
        <>
          {product ? <input type="hidden" name="id" value={product.id} /> : null}
          <div className="grid grid-cols-3 gap-3">
            <Field label="SKU" error={err("sku")}>
              <Input name="sku" defaultValue={product?.sku} placeholder="DSL" required />
            </Field>
            <Field label="Category" error={err("category")} className="col-span-2">
              <Input name="category" list="product-categories" defaultValue={product?.category} placeholder="Engine" required />
              <datalist id="product-categories">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </Field>
          </div>
          <Field label="Name (English)" error={err("name_en")}>
            <Input name="name_en" defaultValue={product?.nameEn} required />
          </Field>
          <Field label="Name (Khmer)" optional error={err("name_km")}>
            <Input name="name_km" defaultValue={product?.nameKm ?? ""} lang="km" />
          </Field>
          <PriceFields product={product} err={err} />
          {isOwner ? (
            <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 p-3">
              <Field
                label="Cost price (owner only)"
                optional
                error={err("cost_price")}
                hint="Stored in product_costs, which only the owner can read. Same currency as the selling price."
              >
                <Input name="cost_price" inputMode="decimal" defaultValue={currentCost ?? ""} className="bg-white" />
              </Field>
            </div>
          ) : null}
          <CheckboxField name="active" label="Active (can be sold)" defaultChecked={product?.active ?? true} />
        </>
      )}
    </FormDialog>
  );
}

export function ProductArchiveButton({ id, active }: { id: string; active: boolean }) {
  const { pending, run } = useActionRunner();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      disabled={pending}
      title={active ? "Archive (never deleted)" : "Re-activate"}
      aria-label={active ? "Archive product" : "Re-activate product"}
      onClick={() => run(() => setProductActive(id, !active))}
    >
      {active ? <ArchiveIcon /> : <ArchiveRestoreIcon />}
    </Button>
  );
}

// ---------------------------------------------------------------- tank
export type TankRow = {
  id: string;
  code: string;
  name: string;
  facilityId: string;
  productId: string | null;
  capacity: number;
  lowLevel: number;
  active: boolean;
};

export function TankDialog({
  tank,
  facilities,
  products,
}: {
  tank?: TankRow;
  facilities: FacilityOption[];
  products: { id: string; name: string }[];
}) {
  return (
    <FormDialog
      title={tank ? `Edit ${tank.code}` : "Add tank"}
      description={tank ? "The level itself never changes here: record a movement instead." : undefined}
      triggerLabel={tank ? <PencilIcon /> : <><PlusIcon /> Add Tank</>}
      triggerVariant={tank ? "ghost" : "default"}
      triggerAriaLabel={tank ? "Edit tank" : undefined}
      triggerSize={tank ? "icon-sm" : "lg"}
      action={saveTank}
    >
      {(err) => (
        <>
          {tank ? <input type="hidden" name="id" value={tank.id} /> : null}
          <div className="grid grid-cols-3 gap-3">
            <Field label="Code" error={err("code")}>
              <Input name="code" defaultValue={tank?.code} placeholder="PP-D02" required />
            </Field>
            <Field label="Name" error={err("name")} className="col-span-2">
              <Input name="name" defaultValue={tank?.name} placeholder="Diesel Tank B" required />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Facility" error={err("facility_id")}>
              <NativeSelect name="facility_id" defaultValue={tank?.facilityId ?? facilities[0]?.id} required>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.code} · {f.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Product" error={err("product_id")}>
              <NativeSelect name="product_id" defaultValue={tank?.productId ?? ""}>
                <option value="">General (any product)</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Capacity (L)" error={err("capacity_l")}>
              <Input name="capacity_l" inputMode="decimal" defaultValue={tank?.capacity ?? ""} required />
            </Field>
            <Field label="Low level (L)" error={err("low_level_l")} hint="Shows the LOW badge at or below this level">
              <Input name="low_level_l" inputMode="decimal" defaultValue={tank?.lowLevel ?? 0} required />
            </Field>
          </div>
          <CheckboxField name="active" label="Active" defaultChecked={tank?.active ?? true} />
        </>
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------- customer
export type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  type: string;
  termsDays: number;
  notes: string | null;
  active: boolean;
  area: string | null;
  salespersonId: string | null;
};

const digitsOf = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

export function CustomerDialog({
  customer,
  salespeople,
  onSaved,
  triggerLabel,
  triggerVariant,
  triggerSize,
  triggerClassName,
  existing,
}: {
  customer?: CustomerRow;
  /** Owner and manager: who can look after a customer. Without it there is no salesperson field (a salesperson's own new customers are theirs). */
  salespeople?: { id: string; name: string }[];
  /** After saving, with the customer's id (the order screen selects it). */
  onSaved?: (id: string) => void;
  /** Customers already there: warn when a phone number already belongs to one of them. */
  existing?: { id: string; name: string; phone: string | null }[];
  triggerLabel?: React.ReactNode;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
  triggerSize?: React.ComponentProps<typeof Button>["size"];
  triggerClassName?: string;
}) {
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const typed = digitsOf(phone);
  const twin = typed.length >= 6 ? existing?.find((c) => c.id !== customer?.id && digitsOf(c.phone) === typed) : undefined;
  return (
    <FormDialog
      title={customer ? `Edit ${customer.name}` : "Add customer"}
      triggerLabel={triggerLabel ?? (customer ? <PencilIcon /> : <><PlusIcon /> Add Customer</>)}
      triggerVariant={triggerVariant ?? (customer ? "ghost" : "default")}
      triggerAriaLabel={customer ? "Edit customer" : undefined}
      triggerSize={triggerSize ?? (customer ? "icon-sm" : "lg")}
      triggerClassName={triggerClassName}
      action={saveCustomer}
      onSuccess={(data) => {
        if (!customer) setPhone("");
        if (data?.id) onSaved?.(data.id);
      }}
    >
      {(err) => (
        <>
          {customer ? <input type="hidden" name="id" value={customer.id} /> : null}
          <Field label="Name" error={err("name")}>
            <Input name="name" defaultValue={customer?.name} required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone" optional error={err("phone")} hint={twin ? `Already a customer: ${twin.name}` : undefined}>
              <Input name="phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
            </Field>
            <Field label="Type" error={err("type")}>
              <NativeSelect name="type" defaultValue={customer?.type ?? "company"}>
                {Object.entries(CUSTOMER_TYPE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className={cn("grid gap-3", salespeople ? "grid-cols-2" : "grid-cols-1")}>
            <Field label="Area" optional error={err("area")} hint="e.g. district or market">
              <Input name="area" defaultValue={customer?.area ?? ""} />
            </Field>
            {salespeople ? (
              <Field label="Salesperson" optional error={err("salesperson_id")}>
                <NativeSelect name="salesperson_id" defaultValue={customer?.salespersonId ?? ""}>
                  <option value="">—</option>
                  {salespeople.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            ) : null}
          </div>
          <Field label="Payment terms (days)" error={err("terms_days")} hint="0 = due on confirmation (the default)">
            <Input name="terms_days" type="number" min={0} max={365} defaultValue={customer?.termsDays ?? 0} />
          </Field>
          <Field label="Notes" optional error={err("notes")}>
            <Textarea name="notes" defaultValue={customer?.notes ?? ""} rows={2} />
          </Field>
          <CheckboxField name="active" label="Active" defaultChecked={customer?.active ?? true} />
        </>
      )}
    </FormDialog>
  );
}
