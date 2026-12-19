import type { UserRole } from "@/lib/auth";

// Client-safe role labels (lib/auth.ts is server-only because it reads cookies).
export const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: "owner", label: "Owner" },
  { value: "manager", label: "Manager" },
  { value: "staff_sales", label: "Sales staff" },
  { value: "staff_ops", label: "Plant / warehouse" },
  { value: "customer", label: "Customer" },
];
