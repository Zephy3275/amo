import { revalidatePath } from "next/cache";

// Every screen reads live ledger data, so after any write we refresh the
// whole app (tanks, balances and dashboards all depend on the same rows).
export function revalidateAll() {
  revalidatePath("/", "layout");
}
