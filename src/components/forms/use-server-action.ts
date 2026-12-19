"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { ActionResult, FieldErrors } from "@/lib/action-result";

type Success<T> = { ok: true; message?: string; data?: T };

/**
 * Submit a form to a Server Action without React's automatic form reset
 * (so a validation error never wipes what the user typed), with toasts and
 * per-field errors.
 */
export function useServerAction<T = undefined>(
  action: (formData: FormData) => Promise<ActionResult<T>>,
  options?: { onSuccess?: (result: Success<T>) => void; silent?: boolean },
) {
  const [pending, startTransition] = useTransition();
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  function submit(formData: FormData) {
    startTransition(async () => {
      const result = await action(formData);
      if (result.ok) {
        setFieldErrors({});
        if (result.message && !options?.silent) toast.success(result.message);
        options?.onSuccess?.(result);
      } else {
        setFieldErrors(result.fieldErrors ?? {});
        toast.error(result.error);
      }
    });
  }

  return {
    pending,
    submit,
    onSubmit(e: React.FormEvent<HTMLFormElement>) {
      e.preventDefault();
      submit(new FormData(e.currentTarget));
    },
    fieldError(name: string): string | undefined {
      return fieldErrors[name]?.[0];
    },
  };
}

/** Run a Server Action that takes plain arguments (confirm, start, ...). */
export function useActionRunner() {
  const [pending, startTransition] = useTransition();
  function run<T>(fn: () => Promise<ActionResult<T>>, onSuccess?: (result: Success<T>) => void) {
    startTransition(async () => {
      const result = await fn();
      if (result.ok) {
        if (result.message) toast.success(result.message);
        onSuccess?.(result);
      } else {
        toast.error(result.error);
      }
    });
  }
  return { pending, run };
}
