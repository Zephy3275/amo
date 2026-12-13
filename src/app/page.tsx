import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";

// Role-based landing: owner/manager -> /admin, staff -> /staff, customer -> /portal.
// Sign-in lands here too (?next= = the page asked for before signing in).
export default async function Home(props: PageProps<"/">) {
  const { next } = await props.searchParams;
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.profile?.active) redirect("/login?error=inactive");

  // Only follow ?next= inside the user's own portal (no open redirects).
  const home = homeFor(user.profile.role);
  redirect(typeof next === "string" && next.startsWith(home) ? next : home);
}
