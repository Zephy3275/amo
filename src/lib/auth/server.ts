import { createNeonAuth, type NeonAuth } from "@neon/auth/next/server";
import { isNeonConfigured, NEON_AUTH_BASE_URL, NEON_AUTH_COOKIE_SECRET } from "@/lib/env";

// SERVER ONLY. Neon Auth (Neon's managed Better Auth): sign-in, cookie
// sessions, the /api/auth proxy, the route guard in proxy.ts and the
// owner's user admin. Created on first use, so a missing .env.local shows
// the setup screen instead of crashing every module that imports this file.
let instance: NeonAuth | undefined;

export function getAuth(): NeonAuth {
  if (!isNeonConfigured()) {
    throw new Error(
      "Neon is not configured: set NEON_AUTH_BASE_URL, NEON_AUTH_COOKIE_SECRET (32+ characters) and NEON_DATA_API_URL in .env.local",
    );
  }
  instance ??= createNeonAuth({
    baseUrl: NEON_AUTH_BASE_URL,
    cookies: { secret: NEON_AUTH_COOKIE_SECRET },
  });
  return instance;
}
