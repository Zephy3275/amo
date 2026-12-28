-- =====================================================================
-- Fix: the signed-in user is known on every request, also the first one of
-- a new database connection (found 28 Dec 2026).
--
-- auth.uid() belongs to Neon's extension pg_session_jwt (0.5.0). A connection
-- loads the extension when it is first used. When that first use is inside a
-- function (and nearly every policy here starts with is_role()), loading it
-- wipes request.jwt.claims, and until the transaction ends nobody is signed in:
-- every policy says no, so lists come back empty without an error, and functions
-- answer "You are not allowed to ...". Nothing was ever shown to the wrong
-- person, but the first page after the database slept could be empty.
-- Measured on development: of 40 requests at once, 38 were taken for nobody.
--
-- current_user_id() reads the same claims itself. The Data API has checked the
-- token before it sets them, and auth.uid() reads nothing else (Neon's docs on
-- pg_session_jwt: without its own key it reads request.jwt.claims), so who may
-- do what does not change. It must not mention auth.uid() at all, not even as
-- a last resort: that alone loads the extension first, and nobody is signed in.
--
-- Everything in this schema now uses it: functions, policies and column
-- defaults. New migrations must too: test:db fails when anything here still
-- says auth.uid().
-- =====================================================================

-- As auth.uid(): null without a token, or when the id in it is not a uuid.
create or replace function public.current_user_id()
returns uuid
language sql stable
as $$
  select case when c.sub ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' then c.sub::uuid end
    from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub' as sub) c
$$;
revoke execute on function public.current_user_id() from public, anonymous;
grant execute on function public.current_user_id() to authenticated;     -- used in the policies

do $$
declare
  r record;
begin
  -- functions: the same body, asking current_user_id()
  for r in
    select pg_get_functiondef(p.oid) as def
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
       and p.proname <> 'current_user_id' and p.prosrc like '%auth.uid()%'
  loop
    execute replace(r.def, 'auth.uid()', 'public.current_user_id()');
  end loop;

  -- policies: the same rule
  for r in
    select c.relname as tbl, p.polname as name,
           replace(pg_get_expr(p.polqual, p.polrelid), 'auth.uid()', 'public.current_user_id()') as uses,
           replace(pg_get_expr(p.polwithcheck, p.polrelid), 'auth.uid()', 'public.current_user_id()') as checks
      from pg_policy p
      join pg_class c on c.oid = p.polrelid
     where c.relnamespace = 'public'::regnamespace
       and concat(pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) like '%auth.uid()%'
  loop
    execute format('alter policy %I on public.%I', r.name, r.tbl)
            || coalesce(' using (' || r.uses || ')', '')
            || coalesce(' with check (' || r.checks || ')', '');
  end loop;

  -- column defaults ("recorded by whoever is signed in")
  for r in
    select c.relname as tbl, a.attname as col
      from pg_attrdef d
      join pg_class c on c.oid = d.adrelid
      join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
     where c.relnamespace = 'public'::regnamespace and pg_get_expr(d.adbin, d.adrelid) = 'auth.uid()'
  loop
    execute format('alter table public.%I alter column %I set default public.current_user_id()', r.tbl, r.col);
  end loop;
end $$;
