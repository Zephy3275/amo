import { cn } from "@/lib/utils";

export type Tone = "green" | "amber" | "red" | "blue" | "gray";

const DOT: Record<Tone, string> = {
  green: "bg-emerald-500",
  amber: "bg-amber-500",
  red: "bg-red-500",
  blue: "bg-blue-500",
  gray: "bg-neutral-400",
};

// Value inks are the dark, text-safe steps of each hue (>= 4.5:1 on white).
const INK: Record<Tone, string> = {
  green: "text-emerald-700",
  amber: "text-amber-700",
  red: "text-red-600",
  blue: "text-blue-700",
  gray: "text-foreground",
};

/** KPI tile from the prototype: dot + label, big value, caption. */
export function StatCard({
  label,
  value,
  caption,
  tone = "gray",
  className,
}: {
  label: string;
  value: React.ReactNode;
  caption?: React.ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <div className={cn("rounded-2xl border bg-card px-6 py-5", className)}>
      <div className="flex items-center gap-2 text-sm font-medium text-foreground/80">
        <span className={cn("size-2 rounded-full", DOT[tone])} aria-hidden />
        {label}
      </div>
      <div className={cn("mt-3 text-[30px] font-bold leading-none tracking-tight", INK[tone])}>{value}</div>
      {caption ? <div className="mt-2.5 text-sm text-muted-foreground">{caption}</div> : null}
    </div>
  );
}

/** Two currencies are never added together: show each on its own line. */
export function StatValueLines({ lines }: { lines: string[] }) {
  if (lines.length <= 1) return <>{lines[0] ?? "—"}</>;
  return (
    <div className="flex flex-col gap-1.5">
      {lines.map((l) => (
        <span key={l} className="text-[22px]">
          {l}
        </span>
      ))}
    </div>
  );
}
