"use client";

import { SearchIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";

function useUrlParam(name: string) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const value = params.get(name) ?? "";
  const set = (next: string) => {
    const sp = new URLSearchParams(params.toString());
    if (next) sp.set(name, next);
    else sp.delete(name);
    const qs = sp.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };
  return { value, set, pending };
}

/** Search box synced to ?q= (debounced), filtering happens on the server. */
export function SearchInput({ placeholder, className, param = "q" }: { placeholder: string; className?: string; param?: string }) {
  const { value, set, pending } = useUrlParam(param);
  const [text, setText] = useState(value);

  useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => set(text.trim()), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  return (
    <label className={cn("relative block", className)}>
      <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 size-4.5 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className={cn(
          "h-11 w-full rounded-lg border border-input bg-white pl-10 pr-3 text-[15px] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40",
          pending && "opacity-70",
        )}
      />
    </label>
  );
}

/** Dropdown filter synced to a URL parameter. */
export function FilterSelect({
  param,
  options,
  allLabel,
  className,
}: {
  param: string;
  options: { value: string; label: string }[];
  allLabel: string;
  className?: string;
}) {
  const { value, set } = useUrlParam(param);
  return (
    <NativeSelect value={value} onChange={(e) => set(e.target.value)} className={cn("h-10 w-auto min-w-44", className)} aria-label={allLabel}>
      <option value="">{allLabel}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </NativeSelect>
  );
}
