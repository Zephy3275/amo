import { DropletIcon, FuelIcon } from "lucide-react";
import { isFuel } from "@/lib/products";
import { cn } from "@/lib/utils";

/**
 * The product picture. Until real photos exist (PLAN2 Phase 7 step 3), a
 * neutral placeholder per kind: a pump for fuels, a drop for lubricants.
 */
export function ProductThumb({ category, className }: { category: string; className?: string }) {
  const fuel = isFuel(category);
  const Icon = fuel ? FuelIcon : DropletIcon;
  return (
    <div
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl",
        fuel ? "bg-amber-100 text-amber-700" : "bg-blue-100 text-blue-700",
        className,
      )}
    >
      <Icon className="size-1/2" strokeWidth={1.75} />
    </div>
  );
}
