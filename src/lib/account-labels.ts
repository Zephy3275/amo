import { getTranslations } from "next-intl/server";
import type { ChangePasswordLabels } from "@/components/forms/change-password-dialog";

/**
 * SERVER ONLY. The words of the "Change password" dialog, from the message
 * files: the staff screens use the person's language, the admin screens "en".
 */
export async function passwordLabels(locale?: string): Promise<ChangePasswordLabels> {
  const t = locale ? await getTranslations({ locale }) : await getTranslations();
  return {
    title: t("account.changePassword"),
    hint: t("account.changePasswordHint"),
    current: t("account.currentPassword"),
    next: t("account.newPassword"),
    repeat: t("account.repeatPassword"),
    save: t("common.save"),
    cancel: t("common.cancel"),
    saving: t("common.saving"),
  };
}
