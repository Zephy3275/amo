"use client";

import { BanknoteIcon, PencilIcon, Undo2Icon } from "lucide-react";
import { Field } from "@/components/field";
import { moneyLines } from "@/components/money";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { markPayPaid, savePayRate, savePayWarning, voidPayStatement } from "@/lib/actions/pay";
import { formatBoxes, formatMonth } from "@/lib/format";
import { type PayNumbers, rateParts } from "@/lib/pay";
import { cn } from "@/lib/utils";
import { FormDialog } from "./form-dialog";

type RateNumbers = { usdPerBox: number | null; ownPercent: number | null; sharedPercent: number | null };

/**
 * A new rate from a month on: everyone's usual one, or (with `person`) one
 * salesperson's own, where an empty field means "the usual one".
 */
export function PayRateDialog({
  person,
  current,
  usual,
  months,
  month,
}: {
  person?: { id: string; name: string };
  /** The numbers typed before, to start from. */
  current: RateNumbers | null;
  usual: RateNumbers | null;
  /** The months to choose from, and the one to start on ("2027-01"). */
  months: string[];
  month: string;
}) {
  const typed = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
  const usualHint = (n: number | null | undefined) => (person ? `usual: ${n ?? 0}` : undefined);
  return (
    <FormDialog
      title={person ? `Rate for ${person.name}` : "Usual rate"}
      description={
        <>
          {person ? "Leave a field empty to use the usual rate. " : "For everyone without a rate of their own. "}
          It counts for the whole month you choose and every month after it. Earlier months keep their rate.
        </>
      }
      triggerLabel={person ? <PencilIcon /> : current ? "Change rate" : "Set rate"}
      triggerVariant={person ? "ghost" : current ? "outline" : "default"}
      triggerSize={person ? "icon-sm" : "sm"}
      triggerAriaLabel={person ? `Change the rate for ${person.name}` : undefined}
      action={savePayRate}
      submitLabel="Save rate"
    >
      {(err) => (
        <>
          {person ? <input type="hidden" name="salesperson_id" value={person.id} /> : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Dollars for one box" error={err("usd_per_box")}>
              <Input name="usd_per_box" inputMode="decimal" defaultValue={typed(current?.usdPerBox)} placeholder={usualHint(usual?.usdPerBox)} required={!person} />
            </Field>
            <Field label="From" error={err("from_month")}>
              <NativeSelect name="from_month" defaultValue={`${month}-01`}>
                {months.map((m) => (
                  <option key={m} value={`${m}-01`}>
                    {formatMonth(m)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="% of own customers' sales" error={err("own_percent")}>
              <Input name="own_percent" inputMode="decimal" defaultValue={person ? typed(current?.ownPercent) : typed(current?.ownPercent ?? 0)} placeholder={usualHint(usual?.ownPercent)} required={!person} />
            </Field>
            <Field label="% of shared customers' sales" error={err("shared_percent")}>
              <Input name="shared_percent" inputMode="decimal" defaultValue={person ? typed(current?.sharedPercent) : typed(current?.sharedPercent ?? 0)} placeholder={usualHint(usual?.sharedPercent)} required={!person} />
            </Field>
          </div>
        </>
      )}
    </FormDialog>
  );
}

/** Above how many boxes a month the page suggests a lower rate. */
export function PayWarningDialog({ warnBoxes }: { warnBoxes: number }) {
  return (
    <FormDialog
      title="When to warn you"
      description="When all salespeople together sell more boxes than this in a month, this page suggests a lower rate."
      triggerLabel="Change"
      triggerVariant="link"
      triggerSize="xs"
      triggerClassName="h-auto px-1 underline"
      triggerAriaLabel="Change when to warn"
      action={savePayWarning}
    >
      {(err) => (
        <Field label="Boxes in a month" error={err("warn_boxes")}>
          <Input name="warn_boxes" inputMode="numeric" defaultValue={warnBoxes} required />
        </Field>
      )}
    </FormDialog>
  );
}

function Line({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4", strong && "border-t pt-2 text-base font-bold")}>
      <span className={cn(!strong && "text-muted-foreground")}>{label}</span>
      <span className="num text-right">{value}</span>
    </div>
  );
}

/** What the owner is about to pay, once more, and "Mark as paid". The month then keeps these numbers. */
export function MarkPaidDialog({ person, month, running }: { person: PayNumbers & { id: string; name: string }; month: string; /** The month isn't over yet. */ running: boolean }) {
  const { ownBoxes: own, sharedBoxes: shared } = person;
  return (
    <FormDialog
      title={`Pay ${person.name} for ${formatMonth(month)}`}
      description="Mark it as paid once you have given the money. The month then keeps these numbers, whatever changes later."
      triggerLabel={<><BanknoteIcon /> Mark as paid</>}
      triggerVariant="outline"
      triggerSize="sm"
      action={markPayPaid}
      submitLabel="Mark as paid"
    >
      {() => (
        <>
          <input type="hidden" name="salesperson_id" value={person.id} />
          <input type="hidden" name="month" value={`${month}-01`} />
          <input type="hidden" name="pay_usd" value={person.pay.USD} />
          <input type="hidden" name="pay_khr" value={person.pay.KHR} />
          <div className="grid gap-2 rounded-xl bg-muted/60 px-4 py-3 text-sm" data-qa="pay-summary">
            <Line label="Boxes" value={own && shared ? `${formatBoxes(own)} own + ${formatBoxes(shared)} shared = ${formatBoxes(own + shared)}` : formatBoxes(own + shared)} />
            {rateParts(person).map((part, i) => (
              <Line key={part} label={i === 0 ? "Rate" : ""} value={part} />
            ))}
            <Line label="To pay" value={moneyLines(person.pay, "USD").join(" + ")} strong />
          </div>
          {running ? (
            <p className="text-sm font-medium text-amber-700">
              {formatMonth(month)} isn&apos;t over yet. Orders confirmed after this won&apos;t be in this payment.
            </p>
          ) : null}
        </>
      )}
    </FormDialog>
  );
}

/** For a mistake: the month opens again, and the voided payment stays in the history. */
export function VoidPayDialog({ statementId, name, month }: { statementId: string; name: string; month: string }) {
  return (
    <FormDialog
      title={`Void the pay of ${name} for ${formatMonth(month)}`}
      description="For a mistake. The month opens again with the numbers the orders add up to now, and the voided payment stays in the history."
      triggerLabel={<><Undo2Icon /> Void</>}
      triggerVariant="ghost"
      triggerSize="sm"
      triggerClassName="text-destructive"
      action={voidPayStatement}
      submitLabel="Void payment"
    >
      {(err) => (
        <>
          <input type="hidden" name="id" value={statementId} />
          <Field label="Reason" error={err("reason")}>
            <Textarea name="reason" rows={2} required minLength={3} placeholder="e.g. duplicate entry, wrong amount" />
          </Field>
        </>
      )}
    </FormDialog>
  );
}
