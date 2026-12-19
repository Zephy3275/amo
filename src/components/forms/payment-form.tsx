"use client";

import { BanknoteIcon, Undo2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { recordPayment, voidPayment } from "@/lib/actions/sales";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FormDialog } from "./form-dialog";
import type { OpenOrderOption } from "./types";
import { useServerAction } from "./use-server-action";

const METHODS = ["cash", "bank_transfer", "khqr", "cheque", "other"] as const;

function amountText(balance: number, currency: "KHR" | "USD") {
  return currency === "KHR" ? String(Math.round(balance)) : balance.toFixed(2);
}

/**
 * Amount defaults to the full balance (customers normally pay in full);
 * a smaller amount records a partial payment, and more can follow later.
 */
export function PaymentForm({
  orders,
  defaultOrderId,
  canBackdate,
  onDone,
  className,
}: {
  orders: OpenOrderOption[];
  defaultOrderId?: string;
  canBackdate: boolean;
  onDone?: () => void;
  className?: string;
}) {
  const t = useTranslations("payment");
  const tc = useTranslations("common");
  const initial = orders.find((o) => o.id === defaultOrderId) ?? (orders.length === 1 ? orders[0] : undefined);
  const [orderId, setOrderId] = useState(initial?.id ?? "");
  const [amount, setAmount] = useState(initial ? amountText(initial.balance, initial.currency) : "");
  const order = orders.find((o) => o.id === orderId);
  const { pending, onSubmit, fieldError } = useServerAction(recordPayment, { onSuccess: () => onDone?.() });

  if (!orders.length) return <p className="text-sm text-muted-foreground">{t("noOpenOrders")}</p>;

  const numeric = Number(amount.replace(/,/g, ""));
  const remaining = order && Number.isFinite(numeric) ? order.balance - numeric : 0;

  return (
    <form onSubmit={onSubmit} className={cn("grid gap-4", className)}>
      {orders.length === 1 ? (
        <input type="hidden" name="order_id" value={orderId} />
      ) : (
        <Field label={t("order")} error={fieldError("order_id")}>
          <NativeSelect
            name="order_id"
            value={orderId}
            required
            className="h-10"
            onChange={(e) => {
              setOrderId(e.target.value);
              const next = orders.find((o) => o.id === e.target.value);
              setAmount(next ? amountText(next.balance, next.currency) : "");
            }}
          >
            <option value="">{t("chooseOrder")}</option>
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} · {o.customerName} · {formatMoney(o.balance, o.currency)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}

      {order ? (
        <div className="flex items-center justify-between rounded-xl bg-muted/60 px-4 py-3 text-sm">
          <span className="text-muted-foreground">
            {order.code} · {order.customerName}
          </span>
          <span>
            {t("balanceDue")}: <span className="num font-bold">{formatMoney(order.balance, order.currency)}</span>
          </span>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={`${tc("amount")}${order ? ` (${order.currency})` : ""}`}
          error={fieldError("amount")}
          hint={order && remaining > 0.004 ? t("partialNote", { amount: formatMoney(remaining, order.currency) }) : undefined}
        >
          <Input name="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required className="h-10" />
        </Field>
        <Field label={tc("method")} error={fieldError("method")}>
          <NativeSelect name="method" defaultValue="cash" className="h-10">
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`methods.${m}`)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className={cn("grid gap-4", canBackdate && "sm:grid-cols-2")}>
        <Field label={tc("reference")} optional error={fieldError("reference")}>
          <Input name="reference" placeholder="ABA / KHQR transaction id" className="h-10" />
        </Field>
        {canBackdate ? (
          <Field label={t("paidAt")} optional error={fieldError("paid_at")} hint="Leave empty for now">
            <Input name="paid_at" type="datetime-local" className="h-10" />
          </Field>
        ) : null}
      </div>
      <Button type="submit" disabled={pending || !order} className="h-10">
        {pending ? tc("saving") : t("submit")}
      </Button>
    </form>
  );
}

export function PaymentDialog({
  order,
  canBackdate,
  size = "sm",
  variant = "outline",
}: {
  order: OpenOrderOption;
  canBackdate: boolean;
  size?: React.ComponentProps<typeof Button>["size"];
  variant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const t = useTranslations("payment");
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size={size} variant={variant}>
          <BanknoteIcon /> {t("submit")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("subtitle")}</DialogDescription>
        </DialogHeader>
        <PaymentForm orders={[order]} defaultOrderId={order.id} canBackdate={canBackdate} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Owner/manager: void with a reason. The payment stays in the history. */
export function VoidPaymentButton({ paymentId, label }: { paymentId: string; label: string }) {
  return (
    <FormDialog
      title={`Void payment ${label}`}
      description="Voided payments stop counting towards the order but are never deleted."
      triggerLabel={<><Undo2Icon /> Void</>}
      triggerVariant="ghost"
      triggerSize="sm"
      triggerClassName="text-destructive"
      action={voidPayment}
      submitLabel="Void payment"
    >
      {(err) => (
        <>
          <input type="hidden" name="id" value={paymentId} />
          <Field label="Reason" error={err("reason")}>
            <Textarea name="reason" rows={2} required minLength={3} placeholder="e.g. duplicate entry, wrong amount" />
          </Field>
        </>
      )}
    </FormDialog>
  );
}
