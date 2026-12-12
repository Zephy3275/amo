"use client";

import { PlayIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cancelBatch, completeBatch, createBatch, startBatch } from "@/lib/actions/stock";
import type { Enums } from "@/lib/database.types";
import { formatLitres } from "@/lib/format";
import { FormDialog } from "./form-dialog";
import type { FacilityOption, ProductOption, TankOption } from "./types";
import { useActionRunner } from "./use-server-action";

export function BatchDialog({
  facilities,
  products,
  tanks,
  fixedFacilityId,
}: {
  facilities: FacilityOption[];
  products: ProductOption[];
  tanks: TankOption[];
  fixedFacilityId?: string | null;
}) {
  const [facilityId, setFacilityId] = useState(fixedFacilityId ?? facilities[0]?.id ?? "");
  const [productId, setProductId] = useState("");
  const bulk = products.filter((p) => p.unit === "L");
  const outputTanks = tanks.filter(
    (t) => t.active && t.facilityId === facilityId && (!productId || t.productId === null || t.productId === productId),
  );
  return (
    <FormDialog title="New production batch" triggerLabel={<><PlusIcon /> New Batch</>} triggerSize="lg" action={createBatch} submitLabel="Schedule batch">
      {(err) => (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Facility" error={err("facility_id")}>
              <NativeSelect
                name="facility_id"
                value={facilityId}
                onChange={(e) => setFacilityId(e.target.value)}
                disabled={!!fixedFacilityId}
                required
              >
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.code} · {f.name}
                  </option>
                ))}
              </NativeSelect>
              {fixedFacilityId ? <input type="hidden" name="facility_id" value={fixedFacilityId} /> : null}
            </Field>
            <Field label="Product" error={err("product_id")}>
              <NativeSelect name="product_id" value={productId} onChange={(e) => setProductId(e.target.value)} required>
                <option value="">—</option>
                {bulk.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nameEn}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Output tank" optional error={err("output_tank_id")} hint="Required before the batch can be completed">
            <NativeSelect name="output_tank_id" defaultValue="">
              <option value="">Decide later</option>
              {outputTanks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.code} · {t.name} — {formatLitres(t.capacity - t.volume)} free
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Target (L)" error={err("target_qty")}>
              <Input name="target_qty" inputMode="decimal" required />
            </Field>
            <Field label="Scheduled for" optional error={err("scheduled_for")}>
              <Input name="scheduled_for" type="date" />
            </Field>
          </div>
        </>
      )}
    </FormDialog>
  );
}

/** Start / complete / cancel. Completing posts an IN movement (database RPC). */
export function BatchActions({
  id,
  code,
  status,
  target,
  hasOutputTank,
}: {
  id: string;
  code: string;
  status: Enums<"batch_status">;
  target: number;
  hasOutputTank: boolean;
}) {
  const { pending, run } = useActionRunner();
  if (status === "completed" || status === "cancelled") return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex items-center justify-end gap-1">
      {status === "scheduled" ? (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => startBatch(id))}>
          <PlayIcon /> Start
        </Button>
      ) : null}
      <FormDialog
        title={`Complete ${code}`}
        description={
          hasOutputTank
            ? "The actual litres are added to the output tank as an IN movement."
            : "Set an output tank on this batch first (the database will refuse otherwise)."
        }
        triggerLabel="Complete"
        triggerVariant="ghost"
        triggerSize="sm"
        action={completeBatch}
        submitLabel="Complete batch"
      >
        {(err) => (
          <>
            <input type="hidden" name="batch_id" value={id} />
            <Field label="Actual output (L)" error={err("actual_qty")} hint={`Target was ${formatLitres(target)}`}>
              <Input name="actual_qty" inputMode="decimal" defaultValue={target} required autoFocus />
            </Field>
          </>
        )}
      </FormDialog>
      <Button
        size="sm"
        variant="ghost"
        className="text-destructive"
        disabled={pending}
        onClick={() => {
          if (window.confirm(`Cancel batch ${code}? It stays in the history.`)) run(() => cancelBatch(id));
        }}
      >
        <XIcon /> Cancel
      </Button>
    </div>
  );
}
