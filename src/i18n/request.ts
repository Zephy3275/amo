import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { LOCALE_COOKIE, type Locale } from "./config";

// English + Khmer without locale-prefixed URLs: the choice lives in a cookie
// so staff can switch language on any screen (see LocaleSwitcher).
export default getRequestConfig(async () => {
  const store = await cookies();
  const locale: Locale = store.get(LOCALE_COOKIE)?.value === "km" ? "km" : "en";
  return {
    locale,
    timeZone: "Asia/Phnom_Penh",
    messages: (await import(`../messages/${locale}.json`)).default,
  };
});
