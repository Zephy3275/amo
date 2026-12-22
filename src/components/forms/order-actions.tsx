"use client";

import { CheckIcon, TruckIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cancelOrder, confirmOrder, markDelivered } from "@/lib/actions/sales";
import type { Enums } from "@/lib/database.types";
import { FEATURES } from "@/lib/features";
import { FormDialog } from "./form-dialog";
import { useActionRunner } from "./use-server-action";

export function OrderActions({
  orderId,
  code,
  status,
  canCancelConfirmed,
}: {
  orderId: string;
  code: string;
  status: Enums<"order_status">;
  canCancelConfirmed: boolean;
}) {
  const t = useTranslations("order");
  const { pending, run } = useActionRunner();
  const canCancel = status === "draft" || (status === "confirmed" && canCancelConfirmed);

  return (
    <>
      {status === "draft" ? (
        <Button size="lg" disabled={pending} onClick={() => run(() => confirmOrder(orderId))}>
          <CheckIcon /> {t("confirmOrder")}
        </Button>
      ) : null}
      {status === "confirmed" ? (
        <Button size="lg" variant="outline" disabled={pending} onClick={() => run(() => markDelivered(orderId))}>
          <TruckIcon /> {t("markDelivered")}
        </Button>
      ) : null}
      {canCancel ? (
        <FormDialog
          title={`${t("cancelOrder")} ${code}`}
          description={
            status === "confirmed"
              ? FEATURES.stock
                ? "The stock goes back with reversing movements. Void any payments first. The order is kept, marked cancelled."
                : "Void any payments first. The order is kept, marked cancelled."
              : "The draft is kept in the history, marked cancelled."
          }
          triggerLabel={<><XIcon /> {t("cancelOrder")}</>}
          triggerVariant="outline"
          triggerSize="lg"
          triggerClassName="text-destructive"
          action={cancelOrder}
          submitLabel={t("cancelOrder")}
        >
          {(err) => (
            <>
              <input type="hidden" name="id" value={orderId} />
              <Field label="Reason" error={err("reason")}>
                <Textarea name="reason" rows={2} required minLength={3} placeholder="e.g. customer changed the quantity" />
              </Field>
            </>
          )}
        </FormDialog>
      ) : null}
    </>
  );
}
