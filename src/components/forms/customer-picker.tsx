"use client";

import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isNameless, isWholePhone, looksLikePhone, phoneKey, phoneMatches } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type { NewCustomer } from "./customer-dialog";
import type { CustomerRow } from "./types";

/**
 * Searchable customer field for the order screen: type a phone number (either
 * one, however it is written) or part of a name or area. The walk-in customer
 * (for everyone) comes first, then the signed-in person's own and shared
 * customers, then the rest (an owner or manager sees more, sales staff only
 * their own and shared ones). A number or name nobody has can be added as a
 * new customer from here.
 */
export function CustomerPicker({
  customers,
  value,
  onChange,
  onAdd,
  mineId,
  invalid,
  labels,
}: {
  customers: CustomerRow[];
  value: string;
  onChange: (id: string) => void;
  /** Open the "new customer" form with what was typed. */
  onAdd: (start: NewCustomer) => void;
  /** The signed-in user: their customers are listed right after the walk-in. */
  mineId?: string | null;
  invalid?: boolean;
  labels: { choose: string; search: string; noMatch: string; mine: string; shared: string; add: (typed: string) => string };
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = customers.find((c) => c.id === value);

  const typed = query.trim();
  const needle = typed.toLowerCase();
  const isMine = (c: CustomerRow) => Boolean(mineId) && (c.salespersonId === mineId || c.sharedWith.includes(mineId as string));
  const rank = (c: CustomerRow) => (c.forEveryone ? 0 : isMine(c) ? 1 : 2);
  const tag = (c: CustomerRow) => (!isMine(c) ? null : c.sharedWith.length ? labels.shared : labels.mine);
  const matches = customers
    .filter((c) => !needle || c.name.toLowerCase().includes(needle) || (c.area ?? "").toLowerCase().includes(needle) || phoneMatches(typed, c.phone, c.phone2))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, 60);
  // A whole number that isn't anyone's here, or a name that finds nobody: offer to add it.
  const isPhone = looksLikePhone(typed);
  const known = isPhone && matches.some((c) => [c.phone, c.phone2].some((p) => p && phoneKey(p) === phoneKey(typed)));
  const offer = isPhone ? isWholePhone(typed) && !known : typed.length >= 2 && matches.length === 0;

  function choose(id: string) {
    onChange(id);
    setOpen(false);
    setQuery("");
  }
  function add() {
    setOpen(false);
    setQuery("");
    onAdd(isPhone ? { phone: typed } : { name: typed });
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setQuery("");
        setActive(0);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-haspopup="listbox"
          aria-invalid={invalid || undefined}
          data-qa="customer-picker"
          className={cn(
            "flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-lg border bg-transparent px-3 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            invalid && "border-destructive",
          )}
        >
          <span className={cn("truncate", !selected && "text-muted-foreground")}>{selected?.name ?? labels.choose}</span>
          <ChevronsUpDownIcon className="size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 gap-0 p-0">
        <div className="border-b p-2">
          <Input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, matches.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (matches[active]) choose(matches[active].id);
                else if (offer) add();
              }
            }}
            placeholder={labels.search}
            aria-label={labels.search}
            className="h-9"
          />
        </div>
        <ul id={listId} role="listbox" className="max-h-72 overflow-y-auto p-1">
          {matches.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">{labels.noMatch}</li>
          ) : (
            matches.map((c, i) => {
              const under = [isNameless(c) ? null : c.phone, c.phone2, c.area].filter(Boolean).join(" · ");
              return (
                <li
                  key={c.id}
                  role="option"
                  aria-selected={c.id === value}
                  data-customer={c.name}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(c.id)}
                  className={cn("flex cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-sm", i === active && "bg-muted")}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{c.name}</span>
                    {under ? <span className="block truncate text-xs text-muted-foreground">{under}</span> : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {tag(c) ? <span className="text-[11px] text-muted-foreground">{tag(c)}</span> : null}
                    {c.id === value ? <CheckIcon className="size-4" /> : null}
                  </span>
                </li>
              );
            })
          )}
        </ul>
        {offer ? (
          <div className="border-t p-1">
            <Button type="button" variant="ghost" className="h-auto w-full justify-start py-2 text-left whitespace-normal" onClick={add} data-qa="add-typed-customer">
              <PlusIcon /> <span className="min-w-0 break-words">{labels.add(typed)}</span>
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
