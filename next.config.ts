import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

// Note: create-next-app also enabled `cacheComponents` / `partialPrefetching`.
// They are off on purpose: every OILY screen is per-user (auth cookies + RLS)
// and fully dynamic, so there is nothing to prerender yet.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  turbopack: {
    rules: {
      // Tailwind CSS v4 through its Turbopack loader (from the scaffold)
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
