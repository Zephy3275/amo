"use client";

import { LocateFixedIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { saveCustomer, whoseCustomer } from "@/lib/actions/catalog";
import { pointLink } from "@/lib/maps";
import { isNameless, isWholePhone, phoneKey } from "@/lib/phone";
import { CustomerPhoto } from "./customer-photo";
import { CheckboxField, FormDialog } from "./form-dialog";
import type { CustomerRow, Me, Salesperson } from "./types";

const TYPES = ["company", "station", "reseller", "retail"] as const;
/** The choice "Everyone (walk-in)" in the list of people. */
const EVERYONE = "everyone";

/** What a new customer starts with: a number or name typed into the order screen's search. */
export type NewCustomer = { phone?: string; name?: string };

type Shared = {
  customer?: CustomerRow;
  start?: NewCustomer;
  /** Who can look after customers. */
  people: Salesperson[];
  me: Me;
  /** Customers already there: warn when a phone number already belongs to one of them. */
  existing?: CustomerRow[];
};

/**
 * Add or edit a customer, in both portals (Phase 8b). The phone number comes
 * first and the name is optional (Phase 8d): either one is enough. An owner or
 * manager chooses whose customer it is and who shares it; the owner's own
 * customers are hers to decide about. A salesperson's new customer is theirs;
 * they can share their own customers with other sales staff, but only an owner
 * or manager takes someone off again (the database refuses anything else).
 */
export function CustomerDialog({
  onSaved,
  triggerLabel,
  triggerVariant,
  triggerSize,
  triggerClassName,
  open,
  onOpenChange,
  ...shared
}: Shared & {
  /** After saving, with the customer's id (the order screen selects it). */
  onSaved?: (id: string) => void;
  triggerLabel?: React.ReactNode;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
  triggerSize?: React.ComponentProps<typeof Button>["size"];
  triggerClassName?: string;
  /** Give both when something else than the button opens it too. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations("customers");
  const tc = useTranslations("common");
  const { customer } = shared;
  return (
    <FormDialog
      title={customer ? tc("editNamed", { name: customer.name }) : t("add")}
      triggerLabel={triggerLabel ?? (customer ? <PencilIcon /> : <><PlusIcon /> {t("add")}</>)}
      triggerVariant={triggerVariant ?? (customer ? "ghost" : "default")}
      triggerAriaLabel={customer ? t("edit") : undefined}
      triggerSize={triggerSize ?? (customer ? "icon-sm" : "lg")}
      triggerClassName={triggerClassName}
      open={open}
      onOpenChange={onOpenChange}
      action={saveCustomer}
      submitLabel={tc("save")}
      cancelLabel={tc("cancel")}
      pendingLabel={tc("saving")}
      onSuccess={(data) => {
        if (data?.id) onSaved?.(data.id);
      }}
    >
      {(err) => <CustomerFields {...shared} err={err} />}
    </FormDialog>
  );
}

/** The fields: a component of its own, so they start from the saved customer each time the dialog opens. */
function CustomerFields({ customer, start, people, me, existing, err }: Shared & { err: (name: string) => string | undefined }) {
  const t = useTranslations("customers");
  const tt = useTranslations("customerTypes");
  const tc = useTranslations("common");
  const ts = useTranslations("status");
  // Whose customer: a new one belongs to whoever adds it.
  const [main, setMain] = useState(!customer ? me.id : customer.forEveryone ? EVERYONE : (customer.salespersonId ?? ""));
  const shared = customer?.sharedWith ?? [];
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name;
  const isOwner = (id: string | null | undefined) => people.some((p) => p.id === id && p.role === "owner");
  // Whose customer it is: an owner or manager decides, but only the owner about her own (one she shares with a manager).
  const decides = me.boss && !(me.ownersApart && isOwner(customer?.salespersonId));
  const mayShare = decides ? main !== EVERYONE : main === me.id;
  // A salesperson adds other sales staff; an owner or manager already on the customer is shown, but fixed.
  const others = people.filter((p) => p.id !== main && (decides || p.role === "staff_sales" || shared.includes(p.id)));
  const locked = decides ? [] : shared;

  return (
    <>
      {customer ? <input type="hidden" name="id" value={customer.id} /> : null}
      <PhoneFields customer={customer} start={start} me={me} existing={existing} err={err} />
      <div className="grid grid-cols-2 gap-3">
        <Field label={tc("name")} optional error={err("name")} hint={t("nameHint")}>
          <Input name="name" defaultValue={customer ? (isNameless(customer) ? "" : customer.name) : start?.name} autoComplete="off" />
        </Field>
        <Field label={tc("type")} error={err("type")}>
          <NativeSelect name="type" defaultValue={customer?.type ?? "company"}>
            {TYPES.map((v) => (
              <option key={v} value={v}>
                {tt(v)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>

      <div className="grid gap-3 rounded-xl border bg-muted/30 p-3" data-qa="whose-customer">
        {decides ? (
          <Field label={t("lookedAfterBy")} error={err("salesperson_id")}>
            <NativeSelect name="salesperson_id" value={main} onChange={(e) => setMain(e.target.value)}>
              {people
                .filter((p) => !me.ownersApart || p.role !== "owner")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              {/* Someone who left: kept until another person is chosen. */}
              {customer?.salespersonId && !nameOf(customer.salespersonId) ? <option value={customer.salespersonId}>{t("leftPerson")}</option> : null}
              <option value="">{t("nobody")}</option>
              <option value={EVERYONE}>{t("everyone")}</option>
            </NativeSelect>
          </Field>
        ) : main !== me.id ? (
          <p className="text-sm">{t("sharedByName", { name: nameOf(main) ?? t("leftPerson") })}</p>
        ) : null}
        {locked.map((id) => (
          <input key={id} type="hidden" name="shared_with" value={id} />
        ))}
        {mayShare ? (
          others.length ? (
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-[13px] font-medium">{t("sharedWith")}</legend>
              <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                {others.map((p) => {
                  const fixed = locked.includes(p.id);
                  return (
                    <label key={p.id} className="flex items-center gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        name={fixed ? undefined : "shared_with"}
                        value={p.id}
                        defaultChecked={shared.includes(p.id)}
                        disabled={fixed}
                        className="size-4 accent-neutral-900"
                      />
                      {p.name}
                    </label>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {t("sharedHint")}
                {locked.length ? ` ${t("sharedLocked")}` : ""}
              </p>
            </fieldset>
          ) : decides ? null : (
            <p className="text-sm text-muted-foreground">{t("noColleagues")}</p>
          )
        ) : null}
        {err("shared_with") ? <p className="text-xs font-medium text-destructive">{err("shared_with")}</p> : null}
      </div>

      <Field label={t("area")} optional error={err("area")} hint={t("areaHint")}>
        <Input name="area" defaultValue={customer?.area ?? ""} />
      </Field>
      <Field label={t("address")} optional error={err("address")} hint={t("addressHint")}>
        <Input name="address" defaultValue={customer?.address ?? ""} autoComplete="off" />
      </Field>
      <MapLinkField initial={customer?.mapUrl ?? ""} error={err("map_url")} />
      {/* saved by itself, not with this form; a new customer gets one afterwards */}
      {customer ? <CustomerPhoto customerId={customer.id} photo={customer.photo} /> : null}

      <Field label={t("termsField")} error={err("terms_days")} hint={t("termsHint")}>
        <Input name="terms_days" type="number" min={0} max={365} defaultValue={customer?.termsDays ?? 0} />
      </Field>
      <Field label={tc("notes")} optional error={err("notes")}>
        <Textarea name="notes" defaultValue={customer?.notes ?? ""} rows={2} />
      </Field>
      <CheckboxField name="active" label={ts("active")} defaultChecked={customer?.active ?? true} />
    </>
  );
}

/** The phone number, the first thing asked, and a second one for customers who have two. */
function PhoneFields({ customer, start, me, existing, err }: Omit<Shared, "people"> & { err: (name: string) => string | undefined }) {
  const t = useTranslations("customers");
  const [two, setTwo] = useState(Boolean(customer?.phone2));
  const shared = { customer, me, existing };
  return (
    <div className="grid items-start gap-3 sm:grid-cols-2">
      <PhoneField {...shared} name="phone" label={t("phone")} initial={customer?.phone ?? start?.phone ?? ""} error={err("phone")} />
      {two ? (
        <PhoneField {...shared} name="phone2" label={t("phone2")} initial={customer?.phone2 ?? ""} error={err("phone2")} />
      ) : (
        <Button type="button" variant="ghost" size="sm" className="justify-self-start text-muted-foreground sm:mt-6.5" onClick={() => setTwo(true)}>
          <PlusIcon /> {t("addPhone2")}
        </Button>
      )}
    </div>
  );
}

/** One phone number, with a warning when it already is a customer's. */
function PhoneField({
  name,
  label,
  initial,
  customer,
  me,
  existing,
  error,
}: Pick<Shared, "customer" | "me" | "existing"> & { name: "phone" | "phone2"; label: string; initial: string; error?: string }) {
  const t = useTranslations("customers");
  const [phone, setPhone] = useState(initial);
  const [taken, setTaken] = useState<{ key: string; name: string | null } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const key = phoneKey(phone);
  const has = (c: CustomerRow) => phoneKey(c.phone) === key || phoneKey(c.phone2) === key;
  const twin = isWholePhone(phone) ? existing?.find((c) => c.id !== customer?.id && has(c)) : undefined;
  const other = !twin && taken?.key === key ? taken : null;
  const warning = twin ? t("twin", { name: twin.name }) : other ? (other.name ? t("takenBy", { name: other.name }) : t("taken")) : null;

  // The owner has every customer in `existing`. Others don't see everyone's, so ask whose number it is.
  function ask(value: string) {
    clearTimeout(timer.current);
    const own = [customer?.phone, customer?.phone2].some((p) => p && phoneKey(p) === phoneKey(value));
    if ((me.boss && !me.ownersApart) || !isWholePhone(value) || own) return;
    timer.current = setTimeout(async () => {
      const answer = await whoseCustomer(value);
      if (answer.taken) setTaken({ key: phoneKey(value), name: answer.name });
    }, 500);
  }
  useEffect(() => {
    ask(initial); // a number that came along from the search
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Field label={label} optional error={error} hint={warning ? <span className="font-medium text-amber-700">{warning}</span> : undefined}>
      <Input
        name={name}
        value={phone}
        onChange={(e) => {
          setPhone(e.target.value);
          ask(e.target.value);
        }}
        inputMode="tel"
        autoComplete="off"
        maxLength={40}
      />
    </Field>
  );
}

/** A Google Maps link: pasted, or made from where the person is standing. */
function MapLinkField({ initial, error }: { initial: string; error?: string }) {
  const t = useTranslations("customers");
  const [link, setLink] = useState(initial);
  const [state, setState] = useState<"idle" | "asking" | "failed">("idle");

  function locate() {
    if (!navigator.geolocation) return setState("failed");
    setState("asking");
    navigator.geolocation.getCurrentPosition(
      (at) => {
        setLink(pointLink(at.coords.latitude, at.coords.longitude));
        setState("idle");
      },
      () => setState("failed"),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  }

  return (
    <Field
      label={t("mapLink")}
      optional
      error={error}
      hint={state === "failed" ? <span className="font-medium text-amber-700">{t("locationFailed")}</span> : t("mapHint")}
    >
      <div className="flex flex-wrap gap-2">
        <Input name="map_url" value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" autoComplete="off" placeholder="https://maps.app.goo.gl/…" className="min-w-48 flex-1" />
        <Button type="button" variant="outline" onClick={locate} disabled={state === "asking"}>
          <LocateFixedIcon /> {state === "asking" ? t("locating") : t("useLocation")}
        </Button>
      </div>
    </Field>
  );
}
