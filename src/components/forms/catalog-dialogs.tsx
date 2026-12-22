"use client";

import { ArchiveIcon, ArchiveRestoreIcon, ArrowLeftRightIcon, PencilIcon, PlusIcon } from "lucide-react";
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
import type { FacilityOption } from "./types";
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
};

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
          <div className={cn("grid grid-cols-2 gap-3", FEATURES.stock ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
            <Field label="Sold by" error={err("unit")}>
              {/* By the piece is the normal case (22 Dec 2026: AMO sells nothing by the litre). */}
              <NativeSelect name="unit" defaultValue={product?.unit ?? "unit"}>
                <option value="unit">Piece (bottle, box, barrel)</option>
                <option value="L">Litre (bulk, from a tank)</option>
              </NativeSelect>
            </Field>
            <Field label="Currency" error={err("currency")}>
              <NativeSelect name="currency" defaultValue={product?.currency ?? "USD"}>
                <option value="KHR">KHR ៛</option>
                <option value="USD">USD $</option>
              </NativeSelect>
            </Field>
            <Field label="Selling price" error={err("sell_price")}>
              <Input name="sell_price" inputMode="decimal" defaultValue={product?.price ?? ""} required />
            </Field>
            {FEATURES.stock ? (
              <Field label="Low stock at" error={err("low_stock_at")}>
                <Input name="low_stock_at" inputMode="decimal" defaultValue={product?.lowStockAt ?? 0} required />
              </Field>
            ) : null}
          </div>
          {/* Kept as it is while stock is hidden (FEATURES.stock). */}
          {FEATURES.stock ? null : <input type="hidden" name="low_stock_at" value={product?.lowStockAt ?? 0} />}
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
};

export function CustomerDialog({ customer }: { customer?: CustomerRow }) {
  return (
    <FormDialog
      title={customer ? `Edit ${customer.name}` : "Add customer"}
      triggerLabel={customer ? <PencilIcon /> : <><PlusIcon /> Add Customer</>}
      triggerVariant={customer ? "ghost" : "default"}
      triggerAriaLabel={customer ? "Edit customer" : undefined}
      triggerSize={customer ? "icon-sm" : "lg"}
      action={saveCustomer}
    >
      {(err) => (
        <>
          {customer ? <input type="hidden" name="id" value={customer.id} /> : null}
          <Field label="Name" error={err("name")}>
            <Input name="name" defaultValue={customer?.name} required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone" optional error={err("phone")}>
              <Input name="phone" defaultValue={customer?.phone ?? ""} inputMode="tel" />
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
