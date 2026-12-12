import Link from "next/link";
import { cn } from "@/lib/utils";

const TONES = {
  gray: { idle: "border-neutral-300 text-foreground", dot: "bg-neutral-400" },
  amber: { idle: "border-amber-200 text-amber-800", dot: "bg-amber-500" },
  blue: { idle: "border-blue-200 text-blue-700", dot: "bg-blue-500" },
  green: { idle: "border-emerald-200 text-emerald-700", dot: "bg-emerald-500" },
  red: { idle: "border-red-200 text-red-700", dot: "bg-red-500" },
} as const;

export type Chip = { value: string; label: string; count: number; tone: keyof typeof TONES };

/** Status filter chips with counts (prototype: All / Not yet paid / Partly paid / ...). */
export function FilterChips({ chips, active, hrefFor }: { chips: Chip[]; active: string; hrefFor: (value: string) => string }) {
  return (
    <div className="mb-5 flex flex-wrap gap-2.5">
      {chips.map((c) => {
        const t = TONES[c.tone];
        const selected = c.value === active;
        return (
          <Link
            key={c.value || "all"}
            href={hrefFor(c.value)}
            scroll={false}
            aria-current={selected ? "true" : undefined}
            className={cn(
              "inline-flex items-center gap-2 rounded-full border bg-white px-4 py-2 text-sm font-medium transition-colors hover:bg-muted/60",
              t.idle,
              selected && "border-2 border-neutral-900 text-foreground",
            )}
          >
            <span className={cn("size-2 rounded-full", t.dot)} aria-hidden />
            {c.label}
            <span className="num grid min-w-6 place-items-center rounded-full bg-muted px-1.5 text-xs font-semibold text-foreground">{c.count}</span>
          </Link>
        );
      })}
    </div>
  );
}
