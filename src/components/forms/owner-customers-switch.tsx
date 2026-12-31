"use client";

import { Switch } from "@/components/ui/switch";
import { setManagersSeeOwnerCustomers } from "@/lib/actions/catalog";
import { useActionRunner } from "./use-server-action";

/** The owner's own switch, under her customers: whether managers see the ones she looks after herself (Phase 8d). */
export function OwnerCustomersSwitch({ on }: { on: boolean }) {
  const { pending, run } = useActionRunner();
  return (
    <label className="mt-4 flex cursor-pointer items-center justify-between gap-4 rounded-xl border bg-card px-4 py-3 text-sm" data-qa="owner-customers-switch">
      <span>
        <span className="font-medium">Managers can see my own customers</span>
        <span className="block text-xs text-muted-foreground">
          Off: only you see the customers you look after, with their orders and payments. The people you share one with see that one.
        </span>
      </span>
      <Switch checked={on} disabled={pending} onCheckedChange={(next) => run(() => setManagersSeeOwnerCustomers(next))} aria-label="Managers can see my own customers" />
    </label>
  );
}
