"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type SignInState, signIn } from "@/lib/actions/auth";

export function LoginForm({ next, initialError }: { next?: string; initialError?: "inactive" }) {
  const t = useTranslations("login");
  const [state, formAction, pending] = useActionState<SignInState, FormData>(signIn, null);
  const error = state?.error ?? initialError;

  return (
    <form action={formAction} className="grid gap-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label={t("email")} htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required defaultValue={state?.email} className="h-10" />
      </Field>
      <Field label={t("password")} htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required className="h-10" />
      </Field>
      {error ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error === "inactive"
            ? t("errorInactive")
            : error === "unavailable"
              ? t("errorUnavailable")
              : error === "config"
                ? "Neon is not configured."
                : t("errorInvalid")}
        </p>
      ) : null}
      <Button type="submit" disabled={pending} className="h-10 w-full text-[15px]">
        {pending ? t("submitting") : t("submit")}
      </Button>
    </form>
  );
}
