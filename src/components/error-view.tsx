"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/** Shared fallback for error.tsx boundaries (Next 16: `retry`, error is unknown). */
export function ErrorView({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : "";
  const message = error instanceof Error ? error.message : String(error);

  useEffect(() => {
    console.error("[oily] render error", { digest, message });
  }, [digest, message]);

  return (
    <div className="mx-auto max-w-lg rounded-2xl border bg-card p-8 text-center">
      <h2 className="text-lg font-bold">Something went wrong</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        The page could not be loaded. Your data is safe: nothing is saved unless the database accepts it.
      </p>
      {digest ? <p className="mt-2 font-mono text-xs text-muted-foreground">Reference: {digest}</p> : null}
      <Button className="mt-5" onClick={() => retry()}>
        Try again
      </Button>
    </div>
  );
}
