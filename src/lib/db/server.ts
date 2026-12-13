import { fetchWithToken, NeonPostgrestClient } from "@neon/postgrest-js";
import { getSessionToken } from "@/lib/auth/token";
import type { Database } from "@/lib/database.types";
import { NEON_DATA_API_URL } from "@/lib/env";

export type DB = NeonPostgrestClient<Database>;

// SERVER ONLY. Data API client for Server Components, Server Actions and
// Route Handlers. Every request carries the signed-in user's JWT, so the
// Data API runs it as `authenticated` with auth.uid() = that user and RLS
// applies. Same query syntax as supabase-js: .from().select(), .rpc().
// Throws AuthRequiredError when nobody is signed in; pages and actions
// call requireRole()/authorize() first. The browser never gets this URL.
export async function createClient(): Promise<DB> {
  return new NeonPostgrestClient<Database>({
    dataApiUrl: NEON_DATA_API_URL,
    options: { global: { fetch: fetchWithToken(async () => (await getSessionToken())?.jwt ?? null) } },
  });
}
