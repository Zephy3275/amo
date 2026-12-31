"use client";

import { CameraIcon, LoaderCircleIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { useState } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { ActionResult } from "@/lib/action-result";
import { removeCustomerPhoto, saveCustomerPhoto } from "@/lib/actions/catalog";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { cn } from "@/lib/utils";

/** "customers/<id>/<file>" in the storage is /api/photos/<id>/<file> here. */
const addressOf = (photo: string) => `/api/photos/${photo.replace(/^customers\//, "")}`;

/**
 * The picture of a customer's shop (Phase 8d): tap to see it large, or an empty
 * place to take, choose or drop one. Never required. Nothing at all while
 * photos are off, or for the walk-in customer (`photo` undefined).
 */
export function CustomerPhoto({ customerId, photo, className }: { customerId: string; photo: string | null | undefined; className?: string }) {
  return photo === undefined ? null : <Photo customerId={customerId} photo={photo} className={className} />;
}

function Photo({ customerId, photo, className }: { customerId: string; photo: string | null; className?: string }) {
  const t = useTranslations("customers");
  const tc = useTranslations("common");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  async function run(work: () => Promise<ActionResult>) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await work();
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
    } catch {
      toast.error(t("photoFailed"));
    } finally {
      setBusy(false);
    }
  }
  const add = (file: File | undefined) =>
    file &&
    run(async () => {
      const small = await shrinkPhoto(file).catch(() => null);
      if (!small) return { ok: false, error: t("photoUnreadable") };
      const form = new FormData();
      form.set("id", customerId);
      form.set("photo", small, "shop.jpg");
      return saveCustomerPhoto(form);
    });

  // A phone offers its camera and its pictures for this.
  const input = (
    <input
      type="file"
      accept="image/*"
      className="sr-only"
      disabled={busy}
      onChange={(e) => {
        add(e.target.files?.[0]);
        e.target.value = ""; // the same file can be chosen again
      }}
    />
  );
  const drop = {
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      add(e.dataTransfer.files[0]);
    },
  };

  if (!photo) {
    return (
      <label
        {...drop}
        data-qa="customer-photo-empty"
        className={cn(
          "flex size-20 shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-card p-1 text-center text-[11px] leading-tight text-muted-foreground transition-colors focus-within:ring-[3px] focus-within:ring-ring/50 hover:bg-muted/50",
          className,
        )}
      >
        {busy ? <LoaderCircleIcon className="size-5 animate-spin" /> : <CameraIcon className="size-5" />}
        {busy ? tc("saving") : t("addPhoto")}
        {input}
      </label>
    );
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          {...drop}
          aria-label={t("photo")}
          data-qa="customer-photo"
          className={cn("relative size-20 shrink-0 cursor-pointer overflow-hidden rounded-lg border bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", className)}
        >
          {/* unoptimized: it is small already, and only this person's session may read it */}
          <Image src={addressOf(photo)} alt={t("photo")} fill unoptimized sizes="80px" className="object-cover" />
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("photo")}</DialogTitle>
        </DialogHeader>
        <div className="relative h-[60vh] w-full">
          <Image src={addressOf(photo)} alt={t("photo")} fill unoptimized sizes="100vw" className="object-contain" />
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            disabled={busy}
            onClick={() => {
              if (window.confirm(t("removePhotoSure"))) run(() => removeCustomerPhoto(customerId)).then(() => setOpen(false));
            }}
          >
            <Trash2Icon /> {t("removePhoto")}
          </Button>
          <label className={cn(buttonVariants({ variant: "outline" }), "cursor-pointer focus-within:ring-[3px] focus-within:ring-ring/50", busy && "opacity-50")}>
            {busy ? <LoaderCircleIcon className="animate-spin" /> : <CameraIcon />} {busy ? tc("saving") : t("changePhoto")}
            {input}
          </label>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
