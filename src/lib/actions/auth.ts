"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { LOCALE_COOKIE } from "@/i18n/config";
import { getAuth } from "@/lib/auth/server";
import { isNeonConfigured } from "@/lib/env";
import { formToObject } from "@/lib/validation/common";

export type SignInState = {
  error: "invalid" | "inactive" | "unavailable" | "config" | "input";
  email: string;
} | null;

const signInSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
  next: z.string().optional(),
});

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const email = String(formData.get("email") ?? "");
  if (!isNeonConfigured()) return { error: "config", email };

  const parsed = signInSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { error: "input", email };

  const { error } = await getAuth().signIn.email({ email: parsed.data.email, password: parsed.data.password });
  if (error) {
    // A deactivated user is banned in Neon Auth. @neon/auth reports that as
    // 403 with code "feature_not_supported" and the message "You have been
    // banned from this application..." (the raw API says BANNED_USER), so
    // check both; otherwise they would see "Wrong e-mail or password".
    if (/banned/i.test(`${error.code ?? ""} ${error.message ?? ""}`)) return { error: "inactive", email };
    // 401 is a wrong password; log the rest (e.g. 403 "Invalid origin" when
    // this site's domain is missing from Neon Auth's allowed domains).
    if (error.status !== 401) console.error("[auth] sign-in failed:", error.status, error.code, error.message);
    return { error: error.status >= 500 ? "unavailable" : "invalid", email };
  }

  // The new session cookie reaches the server only with the next request, so
  // the home page checks the profile and picks the portal (and ?next=) there.
  const next = parsed.data.next;
  redirect(next?.startsWith("/") && !next.startsWith("//") ? `/?next=${encodeURIComponent(next)}` : "/");
}

export async function signOut() {
  if (isNeonConfigured()) {
    const { error } = await getAuth().signOut();
    if (error) console.error("[auth] sign-out failed:", error.status, error.message);
  }
  redirect("/login");
}

export async function setLocale(locale: string) {
  const store = await cookies();
  store.set(LOCALE_COOKIE, locale === "km" ? "km" : "en", {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
}
