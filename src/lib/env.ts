// Public Supabase settings. Read through these helpers so a missing value
// shows a setup screen instead of crashing the app.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";

export function isSupabaseConfigured(): boolean {
  return SUPABASE_URL.startsWith("http") && SUPABASE_PUBLISHABLE_KEY.length > 20;
}

// Neon settings. All server only: none of them may get a NEXT_PUBLIC_ prefix.
export const NEON_AUTH_BASE_URL = process.env.NEON_AUTH_BASE_URL ?? "";
export const NEON_AUTH_COOKIE_SECRET = process.env.NEON_AUTH_COOKIE_SECRET ?? "";
export const NEON_DATA_API_URL = process.env.NEON_DATA_API_URL ?? "";

/** Neon Auth refuses cookie secrets shorter than 32 characters. */
export function isNeonConfigured(): boolean {
  return (
    NEON_AUTH_BASE_URL.startsWith("https://") &&
    NEON_DATA_API_URL.startsWith("https://") &&
    NEON_AUTH_COOKIE_SECRET.length >= 32
  );
}
