"use client";

import { ErrorView } from "@/components/error-view";

export default function StaffError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} />;
}
