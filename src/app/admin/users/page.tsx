import { CreateUserDialog, EditUserDialog } from "@/components/forms/user-dialogs";
import { PageHeader } from "@/components/page-header";
import { ActiveBadge, Pill } from "@/components/status-badges";
import { EmptyState, TableCard, TD, TH } from "@/components/table-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole, ROLE_LABELS } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const metadata = { title: "Users" };

// OWNER ONLY. Profiles come through RLS; e-mail addresses live in auth.users
// and are read with the Admin API (secret key, server side) when configured.
export default async function UsersPage() {
  const me = await requireRole("owner");
  const supabase = await createClient();
  const [profilesRes, facilitiesRes] = await Promise.all([
    supabase.from("profiles").select("id, full_name, role, facility_id, active, created_at, facility:facilities(code)").order("created_at"),
    supabase.from("facilities").select("id, code, name").eq("active", true).order("code"),
  ]);
  if (profilesRes.error) throw new Error(profilesRes.error.message);
  const facilities = facilitiesRes.data ?? [];

  const admin = createAdminClient();
  const emails = new Map<string, string>();
  if (admin) {
    const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
    for (const u of data?.users ?? []) emails.set(u.id, u.email ?? "");
  }
  const profiles = profilesRes.data ?? [];
  const pending = profiles.filter((p) => !p.active).length;

  return (
    <>
      <PageHeader
        title="Users"
        subtitle={`${profiles.length} accounts${pending ? ` · ${pending} inactive (self sign-ups start inactive)` : ""}`}
        actions={<CreateUserDialog facilities={facilities} enabled={!!admin} />}
      />
      {!admin ? (
        <p className="mb-4 rounded-xl border border-dashed bg-card px-4 py-3 text-sm text-muted-foreground">
          Set <code className="font-mono">SUPABASE_SECRET_KEY</code> on the server to show e-mail addresses and add users here.
        </p>
      ) : null}
      <TableCard>
        {profiles.length === 0 ? (
          <EmptyState title="No users yet" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Name</TableHead>
                <TableHead className={TH}>E-mail</TableHead>
                <TableHead className={TH}>Role</TableHead>
                <TableHead className={TH}>Facility</TableHead>
                <TableHead className={TH}>Status</TableHead>
                <TableHead className={TH}>Since</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {profiles.map((p) => (
                <TableRow key={p.id} className={cn(!p.active && "opacity-60")}>
                  <TableCell className={cn(TD, "font-medium")}>
                    {p.full_name}
                    {p.id === me.id ? <span className="ml-2 text-xs text-muted-foreground">(you)</span> : null}
                  </TableCell>
                  <TableCell className={cn(TD, "font-mono text-[13px] text-muted-foreground")}>{emails.get(p.id) ?? "—"}</TableCell>
                  <TableCell className={TD}>
                    <Pill tone={p.role === "owner" ? "dark" : "gray"} dot={false} className="rounded-md font-medium">
                      {ROLE_LABELS[p.role]}
                    </Pill>
                  </TableCell>
                  <TableCell className={cn(TD, "text-muted-foreground")}>{p.facility?.code ?? "—"}</TableCell>
                  <TableCell className={TD}>
                    <ActiveBadge active={p.active} />
                  </TableCell>
                  <TableCell className={cn(TD, "text-muted-foreground")}>{formatDate(p.created_at)}</TableCell>
                  <TableCell className={cn(TD, "text-right")}>
                    <EditUserDialog
                      user={{ id: p.id, fullName: p.full_name, role: p.role, facilityId: p.facility_id, active: p.active }}
                      facilities={facilities}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
    </>
  );
}
