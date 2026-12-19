import { z } from "zod";

export type FieldErrors = Record<string, string[] | undefined>;

export type ActionResult<T = undefined> =
  | { ok: true; message?: string; data?: T }
  | { ok: false; error: string; fieldErrors?: FieldErrors };

export function success<T = undefined>(message?: string, data?: T): ActionResult<T> {
  return { ok: true, message, data };
}

export function failure(error: string, fieldErrors?: FieldErrors): { ok: false; error: string; fieldErrors?: FieldErrors } {
  return { ok: false, error, fieldErrors };
}

export function fromZodError(error: z.ZodError): { ok: false; error: string; fieldErrors: FieldErrors } {
  const flat = z.flattenError(error);
  const first = flat.formErrors[0] ?? Object.values(flat.fieldErrors).flat()[0] ?? "Please check the form.";
  return { ok: false, error: String(first), fieldErrors: flat.fieldErrors as FieldErrors };
}

/**
 * Turn a PostgREST/Postgres error into a message people can act on.
 * Messages raised by our own triggers/RPCs are already human-readable.
 */
export function fromDbError(error: { message: string; code?: string | null; details?: string | null }): { ok: false; error: string } {
  const { code, message } = error;
  if (code === "42501" || /row-level security|permission denied/i.test(message)) {
    // Our RPCs raise 42501 with a specific sentence; keep it when present.
    if (/^(You|Only|Not allowed)/.test(message)) return { ok: false, error: message };
    return { ok: false, error: "You do not have permission to do that." };
  }
  if (code === "23505") return { ok: false, error: "That code or name is already in use." };
  if (code === "23503") return { ok: false, error: "A referenced record does not exist." };
  if (code === "23514") return { ok: false, error: "A value is out of the allowed range." };
  if (code === "PGRST116") return { ok: false, error: "Record not found." };
  return { ok: false, error: message || "Something went wrong. Please try again." };
}
