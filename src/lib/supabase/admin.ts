import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { SUPABASE_URL } from "@/lib/env";

// SERVER ONLY. Uses the secret key, which bypasses RLS. Import this only
// from Server Actions / Route Handlers that already called requireRole().
// It is used for one thing in the app: the owner's user management
// (creating auth users and reading their e-mail addresses).
export function createAdminClient() {
  if (typeof window !== "undefined") {
    throw new Error("createAdminClient() must never run in the browser");
  }
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) return null;
  return createClient<Database>(SUPABASE_URL, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
