import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

// Text logo until the real AMO logo exists (PLAN2 Phase 9).
export function Brand({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <div className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-[11px] font-bold tracking-tight text-primary-foreground">
        {BRAND.short}
      </div>
      <span className="text-[17px] font-bold tracking-tight">
        {BRAND.short} {label}
      </span>
    </div>
  );
}
