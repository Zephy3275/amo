"use client";

import { MapPinIcon, PencilIcon, PhoneIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { mapHref } from "@/lib/maps";
import { telHref } from "@/lib/phone";
import { CustomerDialog } from "./customer-dialog";
import { CustomerPhoto } from "./customer-photo";
import type { CustomerRow, Me, Salesperson } from "./types";

/**
 * The chosen customer on the order screen: phone numbers, place and photo,
 * filled in from what is saved about them. "Edit" changes the customer itself, so it is
 * right on the next order too. Nothing for the walk-in customer.
 */
export function CustomerCard({
  customer,
  people,
  me,
  existing,
  onSaved,
}: {
  customer: CustomerRow;
  people: Salesperson[];
  me: Me;
  existing: CustomerRow[];
  /** After an edit: read the customers again. */
  onSaved: () => void;
}) {
  const t = useTranslations("customers");
  const map = mapHref(customer);
  const phones = [customer.phone, customer.phone2].filter((p): p is string => Boolean(p));
  const place = [customer.address, customer.area].filter(Boolean).join(" · ");
  if (customer.forEveryone && !phones.length && !place && !map) return null;

  return (
    <div className="flex items-start gap-3 rounded-xl border bg-muted/30 p-3 text-sm" data-qa="customer-card">
      <CustomerPhoto customerId={customer.id} photo={customer.photo} />
      <dl className="grid min-w-0 flex-1 gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <dt className="mt-0.5 shrink-0">
            <PhoneIcon className="size-4 text-muted-foreground" aria-label={t("phone")} />
          </dt>
          <dd className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
            {phones.length
              ? phones.map((phone) => (
                  <a key={phone} href={telHref(phone) ?? undefined} className="num font-medium underline-offset-2 hover:underline">
                    {phone}
                  </a>
                ))
              : <span className="text-muted-foreground">{t("noPhone")}</span>}
          </dd>
        </div>
        <div className="flex min-w-0 items-start gap-2">
          <dt className="mt-0.5 shrink-0">
            <MapPinIcon className="size-4 text-muted-foreground" aria-label={t("address")} />
          </dt>
          <dd className="min-w-0 break-words">
            {map ? (
              <a href={map} target="_blank" rel="noopener noreferrer" className="font-medium underline-offset-2 hover:underline">
                {place || t("map")}
              </a>
            ) : place ? (
              place
            ) : (
              <span className="text-muted-foreground">{t("noAddress")}</span>
            )}
          </dd>
        </div>
      </dl>
      {customer.forEveryone && !me.boss ? null : (
        <CustomerDialog
          customer={customer}
          people={people}
          me={me}
          existing={existing}
          triggerLabel={
            <>
              <PencilIcon /> {t("editShort")}
            </>
          }
          triggerVariant="outline"
          triggerSize="sm"
          onSaved={onSaved}
        />
      )}
    </div>
  );
}
