// THROWAWAY (NEXT-STEPS-NEON.md B0). Delete together with src/app/spike/.
//
//   node --env-file=.env.local scripts/spike-db.mjs          check + create the spike tables
//   node --env-file=.env.local scripts/spike-db.mjs --drop   remove them again
//
// Runs as the database owner over DATABASE_URL_UNPOOLED, which must be the
// development branch's (it creates and drops public.spike_* objects only).
import pg from "pg";
import { pgConnectionString } from "./lib/pg-connection.mjs";

const url = process.env.DATABASE_URL_UNPOOLED;
if (!url) {
  console.error("DATABASE_URL_UNPOOLED is missing from .env.local (NEXT-STEPS-NEON.md A5).");
  process.exit(1);
}

const drop = process.argv.includes("--drop");
const client = new pg.Client({ connectionString: pgConnectionString(url) });
await client.connect();
const one = async (sql) => (await client.query(sql)).rows;

try {
  // ---- Facts the port needs (B1) -------------------------------------
  const [{ server_version }] = await one("show server_version");
  const userId = await one(
    // pg_catalog: information_schema hides columns the role has no privileges on.
    "select format_type(a.atttypid, a.atttypmod) as data_type from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'neon_auth' and c.relname = 'user' and a.attname = 'id' and not a.attisdropped",
  );
  const authFns = await one(
    "select p.proname as name, pg_get_function_result(p.oid) as returns from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'auth' order by 1",
  );
  const roles = await one(
    "select rolname from pg_roles where rolname in ('anonymous','authenticated','authenticator','anon','service_role','neon_service','neondb_owner') order by 1",
  );
  const exts = await one("select extname, extversion from pg_extension order by 1");

  console.log(`Postgres ${server_version}`);
  console.log(`neon_auth."user".id type: ${userId[0]?.data_type ?? "(table not found: is Neon Auth enabled on this branch? A3)"}`);
  console.log(`auth.* functions: ${authFns.map((f) => `${f.name}() -> ${f.returns}`).join(", ") || "(none: is the Data API enabled? A4)"}`);
  console.log(`roles: ${roles.map((r) => r.rolname).join(", ")}`);
  console.log(`extensions: ${exts.map((e) => `${e.extname} ${e.extversion}`).join(", ")}`);
  // npm run seed writes the 30-day history over this owner connection and
  // relies on auth.uid() being NULL here (no JWT), as the triggers expect.
  if (authFns.some((f) => f.name === "uid")) {
    try {
      const [{ uid }] = await one("select auth.uid() as uid");
      console.log(`auth.uid() without a JWT: ${uid === null ? "NULL (good)" : uid}`);
    } catch (error) {
      console.log(`auth.uid() without a JWT raises: ${error.message}  <- tell Claude, the seed needs a change`);
    }
  }

  if (drop) {
    await one(`
      drop view if exists public.spike_levels;
      drop function if exists public.spike_whoami(), public.spike_fail(text), public.spike_seed_mine();
      drop table if exists public.spike_items, public.spike_orders, public.spike_moves, public.spike_tanks;
    `);
    console.log("\nSpike objects dropped. Now click Refresh schema cache in Neon -> Data API.");
  } else {
    if (!authFns.some((f) => f.name === "uid")) {
      console.error("\nauth.uid() does not exist yet. Enable the Data API with 'Use Neon Auth' on this branch first (A4).");
      process.exitCode = 1;
    } else {
      await client.query("begin");
      await one(`
        create table if not exists public.spike_tanks (
          id uuid primary key default gen_random_uuid(),
          code text unique not null
        );
        create table if not exists public.spike_moves (
          id uuid primary key default gen_random_uuid(),
          from_tank_id uuid references public.spike_tanks,
          to_tank_id uuid references public.spike_tanks,
          qty numeric(14,1) not null check (qty > 0),
          user_id uuid not null default auth.uid()
        );
        create table if not exists public.spike_orders (
          id uuid primary key default gen_random_uuid(),
          code text not null,
          status text not null default 'draft',
          confirmed_at timestamptz,
          user_id uuid not null default auth.uid(),
          unique (user_id, code)
        );
        create table if not exists public.spike_items (
          id uuid primary key default gen_random_uuid(),
          order_id uuid not null references public.spike_orders,
          qty numeric(14,1) not null,
          user_id uuid not null default auth.uid()
        );
        insert into public.spike_tanks (code) values ('SPK-A'), ('SPK-B') on conflict do nothing;

        create or replace view public.spike_levels with (security_invoker = true) as
          select t.code,
                 coalesce((select sum(m.qty) from public.spike_moves m where m.to_tank_id = t.id), 0)
               - coalesce((select sum(m.qty) from public.spike_moves m where m.from_tank_id = t.id), 0) as level
          from public.spike_tanks t;

        alter table public.spike_tanks enable row level security;
        alter table public.spike_moves enable row level security;
        alter table public.spike_orders enable row level security;
        alter table public.spike_items enable row level security;
        drop policy if exists spike_tanks_read on public.spike_tanks;
        create policy spike_tanks_read on public.spike_tanks for select to authenticated using (true);
        drop policy if exists spike_moves_own on public.spike_moves;
        create policy spike_moves_own on public.spike_moves for all to authenticated
          using (user_id = auth.uid()) with check (user_id = auth.uid());
        drop policy if exists spike_orders_own on public.spike_orders;
        create policy spike_orders_own on public.spike_orders for all to authenticated
          using (user_id = auth.uid()) with check (user_id = auth.uid());
        drop policy if exists spike_items_own on public.spike_items;
        create policy spike_items_own on public.spike_items for all to authenticated
          using (user_id = auth.uid()) with check (user_id = auth.uid());

        create or replace function public.spike_whoami() returns uuid
          language sql stable as $$ select auth.uid() $$;

        create or replace function public.spike_fail(p_message text) returns void
          language plpgsql as $$ begin raise exception '%', p_message using errcode = 'P0001'; end $$;

        -- Security invoker: runs as the caller, so RLS and auth.uid() apply.
        create or replace function public.spike_seed_mine() returns int
          language plpgsql as $$
          declare a uuid; b uuid; o1 uuid; o2 uuid;
          begin
            if exists (select 1 from public.spike_orders where user_id = auth.uid()) then return 0; end if;
            select id into a from public.spike_tanks where code = 'SPK-A';
            select id into b from public.spike_tanks where code = 'SPK-B';
            insert into public.spike_moves (from_tank_id, to_tank_id, qty) values (null, a, 1000), (a, null, 200), (a, b, 100);
            insert into public.spike_orders (code, status, confirmed_at) values ('SPK-01', 'confirmed', now()) returning id into o1;
            insert into public.spike_orders (code, status) values ('SPK-02', 'draft') returning id into o2;
            insert into public.spike_items (order_id, qty) values (o1, 10), (o1, 20), (o2, 5);
            return 1;
          end $$;

        revoke all on public.spike_tanks, public.spike_moves, public.spike_orders, public.spike_items, public.spike_levels from public;
        grant select on public.spike_tanks, public.spike_levels to authenticated;
        grant select, insert on public.spike_moves, public.spike_orders, public.spike_items to authenticated;
        revoke execute on function public.spike_whoami(), public.spike_fail(text), public.spike_seed_mine() from public;
        grant execute on function public.spike_whoami(), public.spike_fail(text), public.spike_seed_mine() to authenticated;
      `);
      await client.query("commit");
      console.log("\nSpike tables created. Now click Refresh schema cache in Neon -> Data API, then open http://localhost:3000/spike");
    }
  }
} catch (error) {
  await client.query("rollback").catch(() => {});
  console.error(`\nFailed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
