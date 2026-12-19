"use client";

import { BRAND } from "@/lib/brand";

// Replaces the root layout when it fails, so it brings its own <html>/<body>.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : "";
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0 }}>
        <div style={{ textAlign: "center", maxWidth: 420, padding: 24 }}>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>{BRAND.short} is temporarily unavailable</h2>
          <p style={{ color: "#666" }}>Please try again. If it keeps happening, share this reference with support.</p>
          {digest ? <p style={{ fontFamily: "monospace", fontSize: 12, color: "#666" }}>{digest}</p> : null}
          <button
            type="button"
            onClick={() => retry()}
            style={{ marginTop: 12, padding: "8px 16px", borderRadius: 8, background: "#111", color: "#fff", border: 0, cursor: "pointer" }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
