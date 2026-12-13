import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Brand } from "@/components/brand";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { SignOutButton } from "@/components/sign-out-button";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { isNeonConfigured } from "@/lib/env";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

const DEMO_USERS = [
  { email: "owner@oily.test", role: "Owner → /admin" },
  { email: "manager@oily.test", role: "Manager → /admin" },
  { email: "sales@oily.test", role: "Sales staff (PP-REF) → /staff" },
  { email: "ops@oily.test", role: "Plant / warehouse (PP-REF) → /staff" },
];

export default async function LoginPage(props: PageProps<"/login">) {
  const sp = await props.searchParams;
  const next = typeof sp.next === "string" ? sp.next : undefined;
  const inactive = sp.error === "inactive";
  const configured = isNeonConfigured();

  const user = configured ? await getCurrentUser() : null;
  if (user?.profile?.active && !inactive) redirect(homeFor(user.profile.role));
  // Signed in, but no active profile: offer to sign out (e.g. to switch account).
  const signedInWithoutAccess = !!user && !user.profile?.active;

  const t = await getTranslations("login");
  const showDemo = process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_SHOW_DEMO_LOGINS === "true";

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="mb-6 flex w-full max-w-md items-center justify-between">
        <Brand label="" />
        <LocaleSwitcher />
      </div>
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 shadow-xs">
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        <div className="mt-6">{configured ? <LoginForm next={next} initialError={inactive ? "inactive" : undefined} /> : <SetupNotice />}</div>
        {signedInWithoutAccess ? (
          <SignOutButton label={t("signOutInactive", { email: user.email })} className="mt-3 border text-center" />
        ) : null}
      </div>
      {configured && showDemo ? (
        <div className="mt-5 w-full max-w-md rounded-2xl border border-dashed bg-card/60 p-5 text-sm">
          <p className="font-medium">{t("testUsers")}</p>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {DEMO_USERS.map((u) => (
              <li key={u.email} className="flex justify-between gap-3">
                <span className="font-mono text-foreground">{u.email}</span>
                <span>{u.role}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-muted-foreground">
            Password: <span className="font-mono text-foreground">Oily-demo-2026</span>
          </p>
        </div>
      ) : null}
    </div>
  );
}

function SetupNotice() {
  return (
    <div className="space-y-3 text-sm">
      <p className="rounded-lg bg-amber-50 px-3 py-2 font-medium text-amber-900">Neon is not configured yet.</p>
      <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
        <li>
          Create a Neon project at <span className="font-medium text-foreground">neon.com</span> (region: Singapore) with
          a <span className="font-medium text-foreground">development</span> branch, Neon Auth and the Data API.
        </li>
        <li>
          Copy <code className="font-mono text-foreground">.env.example</code> to{" "}
          <code className="font-mono text-foreground">.env.local</code> and fill in the values of the development branch.
        </li>
        <li>
          Run <code className="font-mono text-foreground">npm run db:migrate</code>,{" "}
          <code className="font-mono text-foreground">npm run db:seed</code> and{" "}
          <code className="font-mono text-foreground">npm run seed</code>.
        </li>
        <li>Restart <code className="font-mono text-foreground">npm run dev</code>.</li>
      </ol>
      <p className="text-muted-foreground">Full steps are in README.md.</p>
    </div>
  );
}
