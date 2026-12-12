import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";

// Role-based landing: owner/manager -> /admin, staff -> /staff, customer -> /portal.
export default async function Home() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.profile?.active) redirect("/login?error=inactive");
  redirect(homeFor(user.profile.role));
}
