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

type AuthResult<T> = Promise<{
  data: T | null;
  error: { status: number; statusText?: string; message?: string; code?: string } | null;
}>;

/**
 * Better Auth's admin plugin, as far as we use it. @neon/auth 0.8.2 routes
 * auth.admin.* to it at runtime (POST /admin/<endpoint>) but types it as
 * `unknown`. Answers only a caller with Neon Auth's `admin` role.
 */
export type NeonAdminApi = {
  createUser(args: { email: string; password: string; name: string; role?: string }): AuthResult<{ user: { id: string; email: string } }>;
  setRole(args: { userId: string; role: string }): AuthResult<{ user: { id: string } }>;
  banUser(args: { userId: string; banReason?: string }): AuthResult<{ user: { id: string } }>;
  unbanUser(args: { userId: string }): AuthResult<{ user: { id: string } }>;
  /** Owner's "Set new password" (Phase 8); then revokeUserSessions signs the person out everywhere. */
  setUserPassword(args: { userId: string; newPassword: string }): AuthResult<{ status: boolean }>;
  revokeUserSessions(args: { userId: string }): AuthResult<{ success: boolean }>;
  /** Owner changes a login's e-mail (24 Dec 2026: works on Neon Auth; a taken one is refused, 400). */
  updateUser(args: { userId: string; data: { email: string } }): AuthResult<{ id: string; email: string }>;
};

export function getAdminApi(): NeonAdminApi {
  return getAuth().admin as NeonAdminApi;
}
