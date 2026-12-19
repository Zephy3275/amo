"use client";

import { useLocale } from "next-intl";
import { useTransition } from "react";
import { setLocale } from "@/lib/actions/auth";
import { cn } from "@/lib/utils";

const OPTIONS = [
  { value: "en", label: "EN" },
  { value: "km", label: "ខ្មែរ" },
] as const;

export function LocaleSwitcher({ className }: { className?: string }) {
  const locale = useLocale();
  const [pending, startTransition] = useTransition();
  return (
    <div
      className={cn("inline-flex rounded-lg border bg-white p-0.5 text-sm", pending && "opacity-60", className)}
      role="group"
      aria-label="Language"
    >
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={pending}
          aria-pressed={locale === o.value}
          onClick={() => startTransition(() => setLocale(o.value))}
          className={cn(
            "rounded-md px-2.5 py-1 font-medium transition-colors",
            locale === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
