-- =====================================================================
-- Phase 8c: sales pay (PLAN2 Phase 8c, the owner's requests of 24 Dec 2026).
--
-- What each salesperson sold in a month, and what the owner owes them:
--
--     pay = boxes x dollars per box + a percentage of the sales
--
-- For the owner only: managers and staff read none of it, not in audit_log
-- either. No real rate is written here (this repo is public): a box pays 0
-- until the owner types her rate on the Sales pay page.
--
-- 1. order_salespeople.role: what each person was when the order was confirmed.
--    Sales staff earn on it; an owner or manager takes a part and is paid
--    nothing. Someone promoted later keeps what they earned before.
-- 2. products.pay_box_pieces: how many pieces make one box for sales pay.
--    Empty: 24 for a product that comes in boxes of 24 (bottles), otherwise the
--    product doesn't count. 0: never counts. Only the owner changes it.
-- 3. pay_rates: dollars per box and percent of the sales to their own and to
--    shared customers, from a month on. Rows are only added, so earlier months
--    keep their rate. A row without a person is everyone's usual rate; an empty
--    number on a person's row means "the usual one".
-- 4. pay_settings: above how many boxes a month the page warns the owner.
-- 5. sales_pay(): works a month out from the orders. Nothing is stored until the
--    owner marks a month as paid.
-- 6. pay_statements: a paid month, kept as it was. Voided with a reason, never
--    changed or deleted.
-- =====================================================================

-- ----- 1. who earned on a sale -----------------------------------------------
alter table public.order_salespeople add column role public.user_role;
update public.order_salespeople s set role = p.role from public.profiles p where p.id = s.salesperson_id;
alter table public.order_salespeople alter column role set not null;

-- As in 20261228180000, and it writes down the role.
create or replace function public.orders_note_salespeople()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.order_salespeople (order_id, salesperson_id, role, shared)
  select new.id, p.id, p.role, count(*) over () > 1
    from public.sale_belongs_to(new.customer_id, new.created_by) as who(id)
    join public.profiles p on p.id = who.id
  on conflict (order_id, salesperson_id) do nothing;
  return null;
end $$;

-- ----- 2. how many pieces make one box ------------------------------------------
alter table public.products
  add column pay_box_pieces integer check (pay_box_pieces between 0 and 1000);

create or replace function public.products_pay_rule()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if public.current_user_id() is not null and not public.is_role('owner')
     and new.pay_box_pieces is distinct from (case when tg_op = 'UPDATE' then old.pay_box_pieces end) then
    raise exception 'Only the owner can set how a product counts for sales pay' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger products_pay_rule
  before insert or update of pay_box_pieces on public.products
  for each row execute function public.products_pay_rule();

-- Internal: pieces per box of every product sold by the piece. null: nobody has
-- said and it has no box of 24, so it doesn't count (yet). 0: never counts.
create or replace function public.pay_box_sizes()
returns table (product_id uuid, pieces integer)
language sql stable security definer
set search_path = public
as $$
  select p.id,
         coalesce(p.pay_box_pieces,
                  (select b.bottles from public.product_boxes b where b.product_id = p.id and b.bottles = 24))
    from public.products p
   where p.unit = 'unit'
$$;

-- ----- 3. the rates (rows are only ever added) ------------------------------------
create table public.pay_rates (
  id uuid primary key default gen_random_uuid(),
  salesperson_id uuid references public.profiles,     -- null: everyone's usual rate
  from_month date not null check (extract(day from from_month) = 1),
  usd_per_box numeric(10,2) check (usd_per_box between 0 and 1000),
  own_percent numeric(5,2) check (own_percent between 0 and 100),
  shared_percent numeric(5,2) check (shared_percent between 0 and 100),
  created_by uuid not null default public.current_user_id() references public.profiles,
  created_at timestamptz not null default now(),
  constraint pay_rates_usual_is_complete
    check (salesperson_id is not null or num_nulls(usd_per_box, own_percent, shared_percent) = 0)
);
create index pay_rates_newest_idx on public.pay_rates (salesperson_id, from_month desc, created_at desc);

create trigger pay_rates_no_update
  before update on public.pay_rates
  for each row execute function public.prevent_update();
create trigger pay_rates_no_delete
  before delete on public.pay_rates
  for each row execute function public.prevent_delete();
create trigger audit_pay_rates
  after insert or update or delete on public.pay_rates
  for each row execute function public.audit_trigger();

-- ----- 4. the warning ---------------------------------------------------------------
create table public.pay_settings (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),   -- one row only
  warn_boxes integer not null default 10000 check (warn_boxes between 1 and 10000000),
  updated_at timestamptz not null default now()
);
insert into public.pay_settings default values;

create trigger pay_settings_set_updated_at
  before update on public.pay_settings
  for each row execute function public.set_updated_at();
create trigger pay_settings_no_delete
  before delete on public.pay_settings
  for each row execute function public.prevent_delete();
create trigger audit_pay_settings
  after insert or update or delete on public.pay_settings
  for each row execute function public.audit_trigger();

-- ----- 6. paid months (before 5, which reads them) ------------------------------------
create table public.pay_statements (
  id uuid primary key default gen_random_uuid(),
  salesperson_id uuid not null references public.profiles,
  month date not null check (extract(day from month) = 1),
  -- the numbers it was paid by: boxes, and sales in each currency (never added together)
  own_boxes numeric(20,6) not null,
  shared_boxes numeric(20,6) not null,
  own_usd numeric(20,6) not null,
  shared_usd numeric(20,6) not null,
  own_khr numeric(20,6) not null,
  shared_khr numeric(20,6) not null,
  usd_per_box numeric(10,2) not null,
  own_percent numeric(5,2) not null,
  shared_percent numeric(5,2) not null,
  pay_usd numeric(14,2) not null,
  pay_khr numeric(14,2) not null,
  paid_by uuid not null references public.profiles,
  paid_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.profiles,
  void_reason text
);
create unique index pay_statements_once_a_month on public.pay_statements (salesperson_id, month) where voided_at is null;

create or replace function public.pay_statements_before_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.voided_at is not null
     or (to_jsonb(new) - array['voided_at', 'voided_by', 'void_reason'])
        is distinct from (to_jsonb(old) - array['voided_at', 'voided_by', 'void_reason']) then
    raise exception 'A paid month cannot be changed. Void it and mark it as paid again.';
  end if;
  return new;
end $$;

create trigger pay_statements_before_update
  before update on public.pay_statements
  for each row execute function public.pay_statements_before_update();
create trigger pay_statements_no_delete
  before delete on public.pay_statements
  for each row execute function public.prevent_delete();
create trigger audit_pay_statements
  after insert or update or delete on public.pay_statements
  for each row execute function public.audit_trigger();

-- ----- 5. the calculation -----------------------------------------------------------------
-- Internal: everyone's part of every sale confirmed in a month (Cambodian days).
-- What counts: confirmed and delivered orders, paid or not, on the day they were
-- confirmed; no cancelled orders and no free samples. Boxes = pieces / pieces
-- per box, parts of a box included. Sales = the order's total (lines minus the
-- discount), every product. Everyone on the order gets an equal part.
create or replace function public.sales_pay_parts(p_month date)
returns table (order_id uuid, salesperson_id uuid, earns boolean, shared boolean, people integer,
               boxes numeric, sales numeric, currency public.currency_code)
language sql stable security definer
set search_path = public
as $$
  with sold as (
    select o.id, o.currency, o.discount
      from public.orders o
     where o.status in ('confirmed', 'delivered')
       and o.confirmed_at >= date_trunc('month', p_month::timestamp) at time zone 'Asia/Phnom_Penh'
       and o.confirmed_at < (date_trunc('month', p_month::timestamp) + interval '1 month') at time zone 'Asia/Phnom_Penh'
  ), totals as (
    select s.id,
           coalesce(sum(case when not i.is_sample then i.qty * i.pack_size / nullif(z.pieces, 0) end), 0) as boxes,
           coalesce(sum(i.line_total), 0) - s.discount as sales
      from sold s
      left join public.order_items i on i.order_id = s.id
      left join public.pay_box_sizes() z on z.product_id = i.product_id
     group by s.id, s.discount
  ), heads as (
    select w.order_id, count(*)::integer as people
      from public.order_salespeople w
      join sold s on s.id = w.order_id
     group by w.order_id
  )
  select s.id, w.salesperson_id, w.role = 'staff_sales', w.shared, h.people,
         t.boxes / h.people, t.sales / h.people, s.currency
    from sold s
    join totals t on t.id = s.id
    join heads h on h.order_id = s.id
    join public.order_salespeople w on w.order_id = s.id
$$;

-- One row per person: every active salesperson, and whoever had a part in this
-- month's sales (also people who left). earns = false: their part of sales
-- they made as an owner or manager, which is paid to nobody.
-- Riel and dollars stay apart: boxes are paid in dollars, the percentage in the
-- currency of the sale. Thirds of a box are rounded to 6 decimals once they
-- are added up; money is rounded once, at the end.
create or replace function public.sales_pay(p_month date)
returns table (
  salesperson_id uuid, full_name text, role public.user_role, active boolean, earns boolean, orders integer,
  own_boxes numeric, shared_boxes numeric,
  own_usd numeric, shared_usd numeric, own_khr numeric, shared_khr numeric,
  usd_per_box numeric, own_percent numeric, shared_percent numeric,
  pay_usd numeric, pay_khr numeric
)
language plpgsql stable security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not public.is_role('owner') then
    raise exception 'Only the owner can see sales pay' using errcode = '42501';
  end if;

  return query
  with sums as (
    select x.salesperson_id, x.earns, count(*)::integer as orders,
           round(coalesce(sum(x.boxes) filter (where not x.shared), 0), 6) as own_boxes,
           round(coalesce(sum(x.boxes) filter (where x.shared), 0), 6) as shared_boxes,
           round(coalesce(sum(x.sales) filter (where not x.shared and x.currency = 'USD'), 0), 6) as own_usd,
           round(coalesce(sum(x.sales) filter (where x.shared and x.currency = 'USD'), 0), 6) as shared_usd,
           round(coalesce(sum(x.sales) filter (where not x.shared and x.currency = 'KHR'), 0), 6) as own_khr,
           round(coalesce(sum(x.sales) filter (where x.shared and x.currency = 'KHR'), 0), 6) as shared_khr
      from public.sales_pay_parts(v_month) x
     group by x.salesperson_id, x.earns
  ), listed as (
    select s.salesperson_id as id, s.earns from sums s
    union
    select p.id, true from public.profiles p where p.active and p.role = 'staff_sales'
    union
    select t.salesperson_id, true from public.pay_statements t where t.month = v_month and t.voided_at is null
  ), usual as (
    select r.usd_per_box, r.own_percent, r.shared_percent
      from public.pay_rates r
     where r.salesperson_id is null and r.from_month <= v_month
     order by r.from_month desc, r.created_at desc, r.id desc
     limit 1
  ), rated as (
    select l.id, l.earns,
           case when l.earns then coalesce(mine.usd_per_box, usual.usd_per_box, 0) else 0 end as usd_per_box,
           case when l.earns then coalesce(mine.own_percent, usual.own_percent, 0) else 0 end as own_percent,
           case when l.earns then coalesce(mine.shared_percent, usual.shared_percent, 0) else 0 end as shared_percent
      from listed l
      left join usual on true
      left join lateral (
        select r.usd_per_box, r.own_percent, r.shared_percent
          from public.pay_rates r
         where r.salesperson_id = l.id and r.from_month <= v_month
         order by r.from_month desc, r.created_at desc, r.id desc
         limit 1
      ) mine on true
  )
  select p.id, p.full_name, p.role, p.active, r.earns, coalesce(s.orders, 0),
         coalesce(s.own_boxes, 0), coalesce(s.shared_boxes, 0),
         coalesce(s.own_usd, 0), coalesce(s.shared_usd, 0), coalesce(s.own_khr, 0), coalesce(s.shared_khr, 0),
         r.usd_per_box, r.own_percent, r.shared_percent,
         round(coalesce((s.own_boxes + s.shared_boxes) * r.usd_per_box
                        + s.own_usd * r.own_percent / 100 + s.shared_usd * r.shared_percent / 100, 0), 2),
         round(coalesce(s.own_khr * r.own_percent / 100 + s.shared_khr * r.shared_percent / 100, 0))
    from rated r
    join public.profiles p on p.id = r.id
    left join sums s on s.salesperson_id = r.id and s.earns = r.earns
   order by r.earns desc, p.full_name, p.id;
end $$;

-- The sales behind one person's row: their part of each order.
create or replace function public.sales_pay_orders(p_month date, p_salesperson_id uuid)
returns table (order_id uuid, code text, confirmed_at timestamptz, customer_name text, earns boolean,
               shared boolean, people integer, boxes numeric, sales numeric, currency public.currency_code)
language plpgsql stable security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.is_role('owner') then
    raise exception 'Only the owner can see sales pay' using errcode = '42501';
  end if;
  return query
  select o.id, o.code, o.confirmed_at, c.name, x.earns, x.shared, x.people, round(x.boxes, 6), round(x.sales, 6), x.currency
    from public.sales_pay_parts(p_month) x
    join public.orders o on o.id = x.order_id
    join public.customers c on c.id = o.customer_id
   where x.salesperson_id = p_salesperson_id
   order by o.confirmed_at, o.code;
end $$;

-- Products salespeople sold this month that don't count as boxes, because
-- nobody has said yet how many pieces make one. So nothing is left out unseen.
create or replace function public.sales_pay_skipped(p_month date)
returns table (product_id uuid, name_en text, pieces numeric)
language plpgsql stable security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.is_role('owner') then
    raise exception 'Only the owner can see sales pay' using errcode = '42501';
  end if;
  return query
  select p.id, p.name_en, sum(i.qty * i.pack_size)
    from public.order_items i
    join public.pay_box_sizes() z on z.product_id = i.product_id and z.pieces is null
    join public.products p on p.id = i.product_id
   where not i.is_sample
     and i.order_id in (select x.order_id from public.sales_pay_parts(p_month) x where x.earns)
   group by p.id, p.name_en
   order by p.name_en;
end $$;

-- Marks one person's month as paid: works the numbers out itself and keeps them.
-- The caller sends the amounts it saw on the screen: if an order came in
-- meanwhile, nothing is saved.
create or replace function public.mark_pay_paid(p_salesperson_id uuid, p_month date, p_pay_usd numeric, p_pay_khr numeric)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_pay   record;
  v_id    uuid;
begin
  if not public.is_role('owner') then
    raise exception 'Only the owner can mark sales pay as paid' using errcode = '42501';
  end if;
  if exists (select 1 from public.pay_statements t
              where t.salesperson_id = p_salesperson_id and t.month = v_month and t.voided_at is null) then
    raise exception 'This month is already marked as paid';
  end if;
  select * into v_pay from public.sales_pay(v_month) s where s.salesperson_id = p_salesperson_id and s.earns;
  if not found or (v_pay.pay_usd = 0 and v_pay.pay_khr = 0) then
    raise exception 'There is nothing to pay for this month';
  end if;
  if v_pay.pay_usd is distinct from p_pay_usd or v_pay.pay_khr is distinct from p_pay_khr then
    raise exception 'The numbers changed since you opened this page. Check them, then mark it as paid.';
  end if;

  insert into public.pay_statements (salesperson_id, month, own_boxes, shared_boxes, own_usd, shared_usd, own_khr, shared_khr,
                                     usd_per_box, own_percent, shared_percent, pay_usd, pay_khr, paid_by)
  values (p_salesperson_id, v_month, v_pay.own_boxes, v_pay.shared_boxes, v_pay.own_usd, v_pay.shared_usd, v_pay.own_khr, v_pay.shared_khr,
          v_pay.usd_per_box, v_pay.own_percent, v_pay.shared_percent, v_pay.pay_usd, v_pay.pay_khr, public.current_user_id())
  on conflict (salesperson_id, month) where voided_at is null do nothing
  returning id into v_id;
  if v_id is null then                                   -- two clicks at the same moment
    raise exception 'This month is already marked as paid';
  end if;
  return v_id;
end $$;

create or replace function public.void_pay_statement(p_statement_id uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_role('owner') then
    raise exception 'Only the owner can void sales pay' using errcode = '42501';
  end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then
    raise exception 'A reason is required to void a payment';
  end if;
  update public.pay_statements
     set voided_at = now(), voided_by = public.current_user_id(), void_reason = trim(p_reason)
   where id = p_statement_id and voided_at is null;
  if not found then
    raise exception 'Payment not found or already voided';
  end if;
end $$;

-- ----- who reads and writes it: the owner only ------------------------------------------------
alter table public.pay_rates      enable row level security;
alter table public.pay_settings   enable row level security;
alter table public.pay_statements enable row level security;
create policy pay_rates_select on public.pay_rates for select to authenticated
  using ((select public.is_role('owner')));
create policy pay_rates_insert on public.pay_rates for insert to authenticated
  with check ((select public.is_role('owner')));
create policy pay_settings_select on public.pay_settings for select to authenticated
  using ((select public.is_role('owner')));
create policy pay_settings_update on public.pay_settings for update to authenticated
  using ((select public.is_role('owner')))
  with check ((select public.is_role('owner')));
create policy pay_statements_select on public.pay_statements for select to authenticated
  using ((select public.is_role('owner')));

-- A manager reads the history of every table except cost prices and, now, pay.
alter policy audit_log_select on public.audit_log
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager'))
        and table_name not in ('product_costs', 'pay_rates', 'pay_settings', 'pay_statements'))
  );

-- ----- privileges --------------------------------------------------------------------------------
grant select on public.pay_rates, public.pay_settings, public.pay_statements to authenticated;
grant insert (salesperson_id, from_month, usd_per_box, own_percent, shared_percent) on public.pay_rates to authenticated;
grant update (warn_boxes) on public.pay_settings to authenticated;

revoke execute on function public.products_pay_rule() from public, anonymous, authenticated;
revoke execute on function public.pay_statements_before_update() from public, anonymous, authenticated;
revoke execute on function public.pay_box_sizes() from public, anonymous, authenticated;
revoke execute on function public.sales_pay_parts(date) from public, anonymous, authenticated;
revoke execute on function public.sales_pay(date) from public, anonymous;
revoke execute on function public.sales_pay_orders(date, uuid) from public, anonymous;
revoke execute on function public.sales_pay_skipped(date) from public, anonymous;
revoke execute on function public.mark_pay_paid(uuid, date, numeric, numeric) from public, anonymous;
revoke execute on function public.void_pay_statement(uuid, text) from public, anonymous;
grant execute on function public.sales_pay(date) to authenticated;
grant execute on function public.sales_pay_orders(date, uuid) to authenticated;
grant execute on function public.sales_pay_skipped(date) to authenticated;
grant execute on function public.mark_pay_paid(uuid, date, numeric, numeric) to authenticated;
grant execute on function public.void_pay_statement(uuid, text) to authenticated;
