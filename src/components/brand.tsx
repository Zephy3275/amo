import { cn } from "@/lib/utils";

export function Brand({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <div className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-[11px] font-bold tracking-tight text-primary-foreground">
        OI
      </div>
      <span className="text-[17px] font-bold tracking-tight">OILY {label}</span>
    </div>
  );
}
