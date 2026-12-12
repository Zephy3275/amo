import type { Enums } from "@/lib/database.types";
import { cn } from "@/lib/utils";

type Tone = "green" | "amber" | "red" | "blue" | "gray" | "dark";

const TONES: Record<Tone, { pill: string; dot: string }> = {
  green: { pill: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  amber: { pill: "bg-amber-50 text-amber-800", dot: "bg-amber-500" },
  red: { pill: "bg-red-50 text-red-700", dot: "bg-red-500" },
  blue: { pill: "bg-blue-50 text-blue-700", dot: "bg-blue-500" },
  gray: { pill: "bg-neutral-100 text-neutral-700", dot: "bg-neutral-400" },
  dark: { pill: "bg-neutral-900 text-white", dot: "bg-white" },
};

/** A status is always a word + a dot, never color alone. */
export function Pill({ tone, children, className, dot = true }: { tone: Tone; children: React.ReactNode; className?: string; dot?: boolean }) {
  const t = TONES[tone];
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", t.pill, className)}>
      {dot ? <span className={cn("size-1.5 rounded-full", t.dot)} aria-hidden /> : null}
      {children}
    </span>
  );
}

export type PaymentStatus = "unpaid" | "partial" | "paid" | "overdue";

export const PAYMENT_STATUS_TONE: Record<PaymentStatus, Tone> = {
  unpaid: "amber",
  partial: "blue",
  paid: "green",
  overdue: "red",
};

export function PaymentStatusBadge({
  status,
  daysOverdue,
  labels,
}: {
  status: string | null | undefined;
  daysOverdue?: number | null;
  labels?: Partial<Record<PaymentStatus | "overdueDays", string>>;
}) {
  if (!status) return <span className="text-muted-foreground">—</span>;
  const s = status as PaymentStatus;
  const base = labels?.[s] ?? { unpaid: "Unpaid", partial: "Partial", paid: "Paid", overdue: "Overdue" }[s];
  const text = s === "overdue" && daysOverdue ? labels?.overdueDays ?? `${base} (${daysOverdue}d)` : base;
  return <Pill tone={PAYMENT_STATUS_TONE[s] ?? "gray"}>{text}</Pill>;
}

const ORDER_TONE: Record<Enums<"order_status">, Tone> = {
  draft: "gray",
  confirmed: "blue",
  delivered: "green",
  cancelled: "red",
};

export function OrderStatusBadge({ status, label }: { status: Enums<"order_status"> | null; label?: string }) {
  if (!status) return null;
  return (
    <Pill tone={ORDER_TONE[status]} dot={false} className="font-medium capitalize">
      {label ?? status}
    </Pill>
  );
}

const BATCH_TONE: Record<Enums<"batch_status">, Tone> = {
  scheduled: "gray",
  in_progress: "blue",
  completed: "green",
  cancelled: "red",
};

const BATCH_LABEL: Record<Enums<"batch_status">, string> = {
  scheduled: "Scheduled",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export function BatchStatusBadge({ status }: { status: Enums<"batch_status"> }) {
  return <Pill tone={BATCH_TONE[status]}>{BATCH_LABEL[status]}</Pill>;
}

const MOVEMENT_TONE: Record<Enums<"movement_type">, Tone> = {
  IN: "green",
  OUT: "red",
  TRANSFER: "gray",
  ADJUSTMENT: "blue",
};

export function MovementTypeBadge({ type, label }: { type: Enums<"movement_type">; label?: string }) {
  return (
    <Pill tone={MOVEMENT_TONE[type]} dot={false} className="rounded-md px-2 text-[11px] tracking-wide">
      {label ?? type}
    </Pill>
  );
}

export function ActiveBadge({ active, labels }: { active: boolean; labels?: { active: string; inactive: string } }) {
  return active ? <Pill tone="green">{labels?.active ?? "Active"}</Pill> : <Pill tone="gray">{labels?.inactive ?? "Inactive"}</Pill>;
}

export function TankStatusBadge({ low, active, labels }: { low: boolean; active: boolean; labels?: { low: string; active: string; inactive: string } }) {
  if (!active) return <Pill tone="gray">{(labels?.inactive ?? "Inactive").toUpperCase()}</Pill>;
  if (low) return <Pill tone="amber">{(labels?.low ?? "Low").toUpperCase()}</Pill>;
  return <Pill tone="green">{(labels?.active ?? "Active").toUpperCase()}</Pill>;
}
