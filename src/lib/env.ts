// Neon settings. Read through these helpers so a missing value shows the
// setup screen instead of crashing the app. All server only: none of them
// may get a NEXT_PUBLIC_ prefix.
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
