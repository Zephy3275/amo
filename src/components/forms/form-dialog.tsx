"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { ActionResult } from "@/lib/action-result";
import { cn } from "@/lib/utils";
import { useServerAction } from "./use-server-action";

type ButtonProps = React.ComponentProps<typeof Button>;

/** Dialog + form + Server Action, closing on success. */
export function FormDialog<T = undefined>({
  title,
  description,
  triggerLabel,
  triggerVariant = "default",
  triggerSize = "default",
  triggerClassName,
  triggerAriaLabel,
  action,
  onSuccess,
  submitLabel = "Save",
  cancelLabel = "Cancel",
  pendingLabel = "Saving…",
  className,
  open: openNow,
  onOpenChange,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  triggerLabel: React.ReactNode;
  triggerVariant?: ButtonProps["variant"];
  triggerSize?: ButtonProps["size"];
  triggerClassName?: string;
  triggerAriaLabel?: string;
  action: (formData: FormData) => Promise<ActionResult<T>>;
  /** After a successful save, with the action's data (the dialog has closed). */
  onSuccess?: (data: T | undefined) => void;
  submitLabel?: string;
  /** Translated screens (staff) pass their own words; the admin screens keep English. */
  cancelLabel?: string;
  pendingLabel?: string;
  className?: string;
  /** Give both when something else than the button opens it too. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: (fieldError: (name: string) => string | undefined) => React.ReactNode;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openNow ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const { pending, onSubmit, fieldError } = useServerAction(action, {
    onSuccess: (result) => {
      setOpen(false);
      onSuccess?.(result.data);
    },
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size={triggerSize} className={triggerClassName} aria-label={triggerAriaLabel} title={triggerAriaLabel}>
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className={cn("max-h-[90vh] overflow-y-auto sm:max-w-lg", className)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4">
          {children(fieldError)}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {cancelLabel}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? pendingLabel : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A tick with a label. Give `checked` and `onChange` when the form reacts to it, else `defaultChecked`. */
export function CheckboxField({
  name,
  label,
  hint,
  defaultChecked,
  checked,
  onChange,
}: {
  name: string;
  label: string;
  hint?: string;
  defaultChecked?: boolean;
  checked?: boolean;
  onChange?: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <input
        type="checkbox"
        name={name}
        {...(onChange ? { checked, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.checked) } : { defaultChecked })}
        className="mt-0.5 size-4 accent-neutral-900"
      />
      <span>
        <span className="font-medium">{label}</span>
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
}
