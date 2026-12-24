import { CreateUserDialog, EditUserDialog, SetPasswordDialog } from "@/components/forms/user-dialogs";
import { PageHeader } from "@/components/page-header";
import { ActiveBadge, Pill } from "@/components/status-badges";
import { EmptyState, TableCard, TD, TH } from "@/components/table-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole, ROLE_LABELS, type UserRole } from "@/lib/auth";
import { listNeonUsers } from "@/lib/auth/admin";
import { createClient } from "@/lib/db/server";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "Users" };

type Row = {
  id: string;
  fullName: string;
  email: string | null;
  role: UserRole | null; // null: a Neon Auth login without a profile, so no access
  facilityId: string | null;
  facilityCode: string | null;
  active: boolean;
  banned: boolean;
  since: string | null;
};

// OWNER ONLY. Profiles come through RLS; e-mail addresses, ban status and
// logins without a profile come from Neon Auth's admin API.
export default async function UsersPage() {
  const me = await requireRole("owner");
  const db = await createClient();
  const [profilesRes, facilitiesRes, neon] = await Promise.all([
    db.from("profiles").select("id, full_name, role, facility_id, active, created_at, facility:facilities(code)").order("created_at"),
    db.from("facilities").select("id, code, name").eq("active", true).order("code"),
    listNeonUsers(),
  ]);
  if (profilesRes.error) throw new Error(profilesRes.error.message);
  const facilities = facilitiesRes.data ?? [];
  // One facility (production while facilities are hidden): everyone's is the same, so no column.
  const showFacility = facilities.length !== 1;
  const logins = new Map((neon.ok ? neon.users : []).map((u) => [u.id, u]));

  const rows: Row[] = (profilesRes.data ?? []).map((p) => ({
    id: p.id,
    fullName: p.full_name,
    email: logins.get(p.id)?.email ?? null,
    role: p.role,
    facilityId: p.facility_id,
    facilityCode: p.facility?.code ?? null,
    active: p.active,
    banned: logins.get(p.id)?.banned ?? false,
    since: p.created_at,
  }));
  const hasProfile = new Set(rows.map((r) => r.id));
  for (const u of neon.ok ? neon.users : []) {
    if (hasProfile.has(u.id)) continue;
    rows.push({
      id: u.id,
      fullName: u.name || u.email,
      email: u.email,
      role: null,
      facilityId: null,
      facilityCode: null,
      active: false,
      banned: u.banned,
      since: u.createdAt,
    });
  }
  const inactive = rows.filter((r) => r.role && !r.active).length;
  const noAccess = rows.filter((r) => !r.role).length;
  const subtitle = [`${rows.length} accounts`, inactive && `${inactive} inactive`, noAccess && `${noAccess} without access`]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <PageHeader title="Users" subtitle={subtitle} actions={<CreateUserDialog facilities={facilities} enabled={neon.ok} />} />
      {!neon.ok ? (
        <p className="mb-4 rounded-xl border border-dashed bg-card px-4 py-3 text-sm text-muted-foreground">
          {neon.status === 401 || neon.status === 403 ? (
            <>
              Your login is not a Neon Auth admin, so e-mail addresses are hidden and users cannot be added here. In the Neon
              console open <b>Auth → Users</b>, choose <b>⋯ → Make admin</b> next to your e-mail, then sign out and in again.
            </>
          ) : (
            <>Neon Auth&apos;s user list could not be loaded{neon.status ? ` (HTTP ${neon.status})` : ""}. Try again in a moment.</>
          )}
        </p>
      ) : null}
      <TableCard>
        {rows.length === 0 ? (
          <EmptyState title="No users yet" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Name</TableHead>
                <TableHead className={TH}>E-mail</TableHead>
                <TableHead className={TH}>Role</TableHead>
                {showFacility ? <TableHead className={TH}>Facility</TableHead> : null}
                <TableHead className={TH}>Status</TableHead>
                <TableHead className={TH}>Since</TableHead>
                <TableHead className={cn(TH, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className={cn(!r.active && "opacity-60")}>
                  <TableCell className={cn(TD, "font-medium")}>
                    {r.fullName}
                    {r.id === me.id ? <span className="ml-2 text-xs text-muted-foreground">(you)</span> : null}
                  </TableCell>
                  <TableCell className={cn(TD, "font-mono text-[13px] text-muted-foreground")}>{r.email ?? "—"}</TableCell>
                  <TableCell className={TD}>
                    {r.role ? (
                      <Pill tone={r.role === "owner" ? "dark" : "gray"} dot={false} className="rounded-md font-medium">
                        {ROLE_LABELS[r.role]}
                      </Pill>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  {showFacility ? <TableCell className={cn(TD, "text-muted-foreground")}>{r.facilityCode ?? "—"}</TableCell> : null}
                  <TableCell className={TD}>
                    {!r.role ? (
                      <Pill tone="amber">No access</Pill>
                    ) : r.active && r.banned ? (
                      <Pill tone="red">Login blocked</Pill>
                    ) : (
                      <ActiveBadge active={r.active} />
                    )}
                  </TableCell>
                  <TableCell className={cn(TD, "text-muted-foreground")}>{r.since ? formatDate(r.since) : "—"}</TableCell>
                  <TableCell className={cn(TD, "text-right")}>
                    {neon.ok && r.role && r.id !== me.id ? <SetPasswordDialog user={{ id: r.id, fullName: r.fullName }} /> : null}
                    <EditUserDialog
                      user={{
                        id: r.id,
                        fullName: r.fullName,
                        email: r.email,
                        role: r.role ?? "staff_sales",
                        facilityId: r.facilityId,
                        active: r.role ? r.active : true,
                      }}
                      grantAccess={!r.role}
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
