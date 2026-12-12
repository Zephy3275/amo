import { cn } from "@/lib/utils";

/** White card around a compact table, like the prototype. */
export function TableCard({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("overflow-hidden rounded-2xl border bg-card", className)}>{children}</div>;
}

/** Header cell style: small caps, muted, tracked. */
export const TH = "h-12 bg-neutral-50/80 px-4 text-[12px] font-semibold uppercase tracking-wider text-muted-foreground";
/** Body cell style. */
export const TD = "px-4 py-3.5";

export function EmptyState({ title, hint, className }: { title: string; hint?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("px-6 py-14 text-center", className)}>
      <p className="font-medium">{title}</p>
      {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** Card wrapper for the search + filter row above a table. */
export function FilterBar({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("mb-6 flex flex-col gap-3 rounded-2xl border bg-card p-4 sm:flex-row sm:items-center", className)}>{children}</div>
  );
}
