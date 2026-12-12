"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { LOCALE_COOKIE } from "@/i18n/config";
import { homeFor } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { formToObject } from "@/lib/validation/common";

export type SignInState = { error: "invalid" | "inactive" | "config" | "input"; email: string } | null;

const signInSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
  next: z.string().optional(),
});

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const email = String(formData.get("email") ?? "");
  if (!isSupabaseConfigured()) return { error: "config", email };

  const parsed = signInSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { error: "input", email };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });
  if (error || !data.user) return { error: "invalid", email };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, active")
    .eq("id", data.user.id)
    .maybeSingle();
  if (!profile || !profile.active) {
    await supabase.auth.signOut();
    return { error: "inactive", email };
  }

  // Only follow ?next= inside the user's own portal (no open redirects).
  const home = homeFor(profile.role);
  const next = parsed.data.next;
  redirect(next && next.startsWith(home) && !next.startsWith("//") ? next : home);
}

export async function signOut() {
  if (isSupabaseConfigured()) {
    const supabase = await createClient();
    await supabase.auth.signOut();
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
