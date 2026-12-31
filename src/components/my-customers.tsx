"use client";

import { MapPinIcon, PhoneIcon, SearchIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { CustomerDialog } from "@/components/forms/customer-dialog";
import { CustomerPhoto } from "@/components/forms/customer-photo";
import type { CustomerRow, Me, Salesperson } from "@/components/forms/types";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { mapHref } from "@/lib/maps";
import { phoneMatches, telHref } from "@/lib/phone";
import { cn } from "@/lib/utils";

/** A salesperson's customers as cards: search, tap to call, tap for the map, add, edit and share. */
export function MyCustomers({
  title,
  subtitle,
  customers,
  people,
  me,
}: {
  title: string;
  subtitle: string;
  customers: CustomerRow[];
  people: Salesperson[];
  me: Me;
}) {
  const t = useTranslations("customers");
  const to = useTranslations("order");
  const ts = useTranslations("status");
  const [query, setQuery] = useState("");

  const needle = query.trim().toLowerCase();
  const shown = customers
    .filter(
      (c) =>
        !needle ||
        [c.name, c.area ?? "", c.address ?? ""].some((s) => s.toLowerCase().includes(needle)) ||
        phoneMatches(needle, c.phone, c.phone2),
    )
    .sort((a, b) => Number(b.active) - Number(a.active));

  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name ?? t("leftPerson");
  /** "Mine", "Shared with Dara", or "Sophea's customer, shared with you". */
  const whose = (c: CustomerRow) =>
    c.salespersonId !== me.id
      ? t("sharedByName", { name: nameOf(c.salespersonId) })
      : c.sharedWith.length
        ? t("sharedWithNames", { names: c.sharedWith.map(nameOf).join(", ") })
        : to("myCustomer");

  return (
    <>
      <PageHeader title={title} subtitle={subtitle} actions={<CustomerDialog people={people} me={me} existing={customers} />} />
      <div className="relative mb-4">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={to("searchCustomers")}
          aria-label={to("searchCustomers")}
          className="h-11 bg-white pl-10"
        />
      </div>
      {shown.length === 0 ? (
        <p className="rounded-2xl border bg-card px-5 py-10 text-center text-sm text-muted-foreground">{customers.length ? to("noCustomerMatch") : t("empty")}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((c) => {
            const phones = [c.phone, c.phone2].filter((p): p is string => telHref(p) !== null);
            const map = mapHref(c);
            return (
              <li key={c.id} data-customer={c.name} className={cn("flex flex-col gap-3 rounded-2xl border bg-card p-4", !c.active && "opacity-60")}>
                <div className="flex items-start gap-3">
                  <CustomerPhoto customerId={c.id} photo={c.photo} />
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-semibold break-words">{c.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {whose(c)}
                      {c.active ? "" : ` · ${ts("inactive")}`}
                    </p>
                    {c.area || c.address ? <p className="mt-1 text-sm break-words text-muted-foreground">{[c.area, c.address].filter(Boolean).join(" · ")}</p> : null}
                  </div>
                  <CustomerDialog customer={c} people={people} me={me} existing={customers} triggerVariant="outline" triggerSize="icon-lg" />
                </div>
                <div className="mt-auto grid grid-cols-2 gap-2">
                  {phones.length ? (
                    phones.map((phone) => (
                      <Button key={phone} variant="outline" asChild className="h-11 min-w-0">
                        <a href={telHref(phone) ?? undefined}>
                          <PhoneIcon /> <span className="truncate">{phone}</span>
                        </a>
                      </Button>
                    ))
                  ) : (
                    <span className="grid h-11 place-items-center rounded-lg border border-dashed px-2 text-xs text-muted-foreground">{t("noPhone")}</span>
                  )}
                  {map ? (
                    <Button variant="outline" asChild className="h-11 min-w-0">
                      <a href={map} target="_blank" rel="noopener noreferrer">
                        <MapPinIcon /> {t("map")}
                      </a>
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
