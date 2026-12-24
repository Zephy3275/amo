"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { LOCALE_COOKIE } from "@/i18n/config";
import { type ActionResult, failure, fromZodError, success } from "@/lib/action-result";
import { authorize } from "@/lib/auth";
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

/**
 * Anyone signed in changes their own password (PLAN2 Phase 8). Neon Auth checks
 * the current one; the person stays signed in here (the SDK stores the new
 * session cookie) and every other device of theirs is signed out. Messages
 * follow the staff screens' language; owner and manager screens are English.
 */
export async function changeOwnPassword(formData: FormData): Promise<ActionResult> {
  const auth = await authorize("owner", "manager", "staff_sales", "staff_ops");
  if (!auth.ok) return auth;
  const staff = auth.user.profile.role === "staff_sales" || auth.user.profile.role === "staff_ops";
  const t = await getTranslations({ locale: staff ? await getLocale() : "en", namespace: "account" });

  const parsed = z
    .object({
      current_password: z.string().min(1, t("wrongCurrent")).max(200),
      new_password: z.string().min(8, t("tooShort")).max(72, t("tooLong")),
      repeat_password: z.string(),
    })
    .refine((v) => v.new_password === v.repeat_password, { path: ["repeat_password"], message: t("mismatch") })
    .refine((v) => v.new_password !== v.current_password, { path: ["new_password"], message: t("sameAsCurrent") })
    .safeParse(formToObject(formData));
  if (!parsed.success) return fromZodError(parsed.error);

  const { error } = await getAuth().changePassword({
    currentPassword: parsed.data.current_password,
    newPassword: parsed.data.new_password,
    revokeOtherSessions: true,
  });
  if (error) {
    // A wrong current password: @neon/auth 0.8.2 reports 401 "invalid_credentials"
    // ("Invalid email or password", seen 24 Dec 2026); raw Better Auth says INVALID_PASSWORD.
    if (/^(invalid_credentials|invalid_password)$/i.test(error.code ?? "") || /invalid (email or )?password/i.test(error.message ?? "")) {
      return failure(t("wrongCurrent"), { current_password: [t("wrongCurrent")] });
    }
    console.error("[auth] change password failed:", error.status, error.code, error.message);
    return failure(t("failed"));
  }
  return success(t("changed"));
}

export async function setLocale(locale: string) {
  const store = await cookies();
  store.set(LOCALE_COOKIE, locale === "km" ? "km" : "en", {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
}
