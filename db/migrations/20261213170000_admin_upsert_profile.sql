-- =====================================================================
-- Neon port (NEXT-STEPS-NEON.md B1): profiles are created by the app.
--
-- Neon Auth owns the login accounts and this schema puts no trigger on
-- them, so the owner's Users page creates the login with Neon Auth's
-- admin API, then the profile with admin_upsert_profile() below.
-- =====================================================================

-- The profile rules now guard inserts too. Inserts used to come only from
-- the Supabase sign-up trigger, which the port removed.
create or replace function public.profiles_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and old.role = 'owner' and old.active and (new.role <> 'owner' or not new.active) then
    if not exists (
      select 1 from public.profiles p
      where p.role = 'owner' and p.active and p.id <> old.id
    ) then
      raise exception 'Keep at least one active owner';
    end if;
  end if;
  if new.role in ('staff_sales','staff_ops') and new.active and new.facility_id is null then
    raise exception 'Staff accounts need a facility';
  end if;
  return new;
end $$;

drop trigger profiles_before_update on public.profiles;
drop function public.profiles_before_update();

create trigger profiles_before_write
  before insert or update on public.profiles
  for each row execute function public.profiles_before_write();

-- Owner only: create or update the profile of a Neon Auth user (the
-- Users page calls it right after creating the login). SECURITY DEFINER
-- because no client role may insert into profiles; the owner check is
-- the gate, and the trigger above plus audit_profiles still run.
create or replace function public.admin_upsert_profile(
  p_user_id uuid,
  p_full_name text,
  p_role public.user_role,
  p_facility_id uuid default null,
  p_active boolean default true
)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if public.current_user_role() is distinct from 'owner' then
    raise exception 'Only the owner can manage users' using errcode = '42501';
  end if;
  if p_user_id is null or nullif(trim(p_full_name), '') is null or p_role is null then
    raise exception 'User id, full name and role are required';
  end if;

  insert into public.profiles (id, full_name, role, facility_id, active)
  values (p_user_id, trim(p_full_name), p_role, p_facility_id, coalesce(p_active, true))
  on conflict (id) do update
    set full_name   = excluded.full_name,
        role        = excluded.role,
        facility_id = excluded.facility_id,
        active      = excluded.active;
end $$;

revoke execute on function public.profiles_before_write() from public, anonymous, authenticated;
revoke execute on function public.admin_upsert_profile(uuid, text, public.user_role, uuid, boolean) from public, anonymous;
grant execute on function public.admin_upsert_profile(uuid, text, public.user_role, uuid, boolean) to authenticated;
