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
import { isWholePhone, phoneKey } from "@/lib/phone";
import { CheckboxField, FormDialog } from "./form-dialog";
import type { Me, Salesperson } from "./types";

export type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  type: string;
  termsDays: number;
  notes: string | null;
  active: boolean;
  area: string | null;
  address: string | null;
  /** A Google Maps link. */
  mapUrl: string | null;
  /** Whose customer it is. */
  salespersonId: string | null;
  /** Who else looks after it. */
  sharedWith: string[];
  /** The walk-in customer: everyone sells to it. */
  forEveryone: boolean;
};

const TYPES = ["company", "station", "reseller", "retail"] as const;
/** The choice "Everyone (walk-in)" in the list of people. */
const EVERYONE = "everyone";

type Shared = {
  customer?: CustomerRow;
  /** Who can look after customers. */
  people: Salesperson[];
  me: Me;
  /** Customers already there: warn when a phone number already belongs to one of them. */
  existing?: { id: string; name: string; phone: string | null }[];
};

/**
 * Add or edit a customer, in both portals (Phase 8b). An owner or manager
 * chooses whose customer it is and who shares it. A salesperson's new customer
 * is theirs; they can share their own customers with other sales staff, but
 * only an owner or manager takes someone off again (the database refuses
 * anything else).
 */
export function CustomerDialog({
  onSaved,
  triggerLabel,
  triggerVariant,
  triggerSize,
  triggerClassName,
  ...shared
}: Shared & {
  /** After saving, with the customer's id (the order screen selects it). */
  onSaved?: (id: string) => void;
  triggerLabel?: React.ReactNode;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
  triggerSize?: React.ComponentProps<typeof Button>["size"];
  triggerClassName?: string;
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
function CustomerFields({ customer, people, me, existing, err }: Shared & { err: (name: string) => string | undefined }) {
  const t = useTranslations("customers");
  const tt = useTranslations("customerTypes");
  const tc = useTranslations("common");
  const ts = useTranslations("status");
  // Whose customer: a new one belongs to whoever adds it.
  const [main, setMain] = useState(!customer ? me.id : customer.forEveryone ? EVERYONE : (customer.salespersonId ?? ""));
  const shared = customer?.sharedWith ?? [];
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name;
  const mayShare = me.boss ? main !== EVERYONE : main === me.id;
  // A salesperson adds other sales staff; an owner or manager already on the customer is shown, but fixed.
  const others = people.filter((p) => p.id !== main && (me.boss || p.role === "staff_sales" || shared.includes(p.id)));
  const locked = me.boss ? [] : shared;

  return (
    <>
      {customer ? <input type="hidden" name="id" value={customer.id} /> : null}
      <Field label={tc("name")} error={err("name")}>
        <Input name="name" defaultValue={customer?.name} required />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <PhoneField customer={customer} me={me} existing={existing} error={err("phone")} />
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
        {me.boss ? (
          <Field label={t("lookedAfterBy")} error={err("salesperson_id")}>
            <NativeSelect name="salesperson_id" value={main} onChange={(e) => setMain(e.target.value)}>
              {people.map((p) => (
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
          ) : me.boss ? null : (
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

/** Phone number, with a warning when it already is a customer's. */
function PhoneField({ customer, me, existing, error }: Pick<Shared, "customer" | "me" | "existing"> & { error?: string }) {
  const t = useTranslations("customers");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [taken, setTaken] = useState<{ key: string; name: string | null } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const key = phoneKey(phone);
  const twin = isWholePhone(phone) ? existing?.find((c) => c.id !== customer?.id && phoneKey(c.phone) === key) : undefined;
  const other = !twin && taken?.key === key ? taken : null;
  const warning = twin ? t("twin", { name: twin.name }) : other ? (other.name ? t("takenBy", { name: other.name }) : t("taken")) : null;

  function type(value: string) {
    setPhone(value);
    clearTimeout(timer.current);
    // An owner or manager has every customer in `existing`. Sales staff only have their own, so ask whose number it is.
    if (me.boss || !isWholePhone(value) || phoneKey(value) === phoneKey(customer?.phone)) return;
    timer.current = setTimeout(async () => {
      const answer = await whoseCustomer(value);
      if (answer.taken) setTaken({ key: phoneKey(value), name: answer.name });
    }, 500);
  }

  return (
    <Field label={t("phone")} optional error={error} hint={warning ? <span className="font-medium text-amber-700">{warning}</span> : undefined}>
      <Input name="phone" value={phone} onChange={(e) => type(e.target.value)} inputMode="tel" autoComplete="off" />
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
