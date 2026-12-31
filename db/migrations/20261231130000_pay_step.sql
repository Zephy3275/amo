-- =====================================================================
-- Phase 8d, 4: sales pay in two steps (the owner's rule of 28 Dec 2026; Zeph,
-- 31 Dec 2026): the first boxes of a month pay one amount each, every box
-- after that a lower one.
--
-- 1. pay_rates: first_boxes ("for the first ... boxes a month") and usd_after
--    ("then, for each box"). Both or neither. Only the boxes above the limit get
--    the other amount, unlike her price list, where a step counts for every box.
--    On one person's own rate an empty step means the usual one.
-- 2. One sale is one full box of 24 bottles. Smaller boxes and single bottles add
--    up over the month, own and shared together; what is left over at the end of
--    the month and doesn't fill a box is not paid. (Until now parts of a box
--    counted too.) sales_pay() returns the full boxes as counted_boxes.
-- 3. pay_statements keeps the step and the full boxes a month was paid by.
-- 4. The warning above 10,000 boxes a month is gone: the step replaces it.
--
-- As before, no real number is written here (this repo is public): the owner
-- types hers on the Sales pay page, and until then a box pays 0.
-- =====================================================================

-- ----- 1. the step --------------------------------------------------------------
alter table public.pay_rates
  add column first_boxes integer check (first_boxes between 1 and 1000000),
  add column usd_after numeric(10,2) check (usd_after between 0 and 1000),
  add constraint pay_rates_step_is_complete check (num_nulls(first_boxes, usd_after) <> 1);
grant insert (first_boxes, usd_after) on public.pay_rates to authenticated;

-- ----- 3. paid months -------------------------------------------------------------
alter table public.pay_statements
  add column counted_boxes integer,            -- null: paid before this rule (test data only)
  add column first_boxes integer,
  add column usd_after numeric(10,2);

-- ----- 4. the old warning -----------------------------------------------------------
drop table public.pay_settings;

-- ----- 2. the calculation -------------------------------------------------------------
-- As in 20261228210000, with the step and full boxes. It returns more columns, so it is made anew.
drop function public.sales_pay(date);
create function public.sales_pay(p_month date)
returns table (
  salesperson_id uuid, full_name text, role public.user_role, active boolean, earns boolean, orders integer,
  own_boxes numeric, shared_boxes numeric, counted_boxes integer,
  own_usd numeric, shared_usd numeric, own_khr numeric, shared_khr numeric,
  usd_per_box numeric, first_boxes integer, usd_after numeric, own_percent numeric, shared_percent numeric,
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
           -- rounded first: three thirds of a box are one box, not 0.999...
           floor(round(sum(x.boxes), 6))::integer as counted_boxes,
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
    select r.usd_per_box, r.first_boxes, r.usd_after, r.own_percent, r.shared_percent
      from public.pay_rates r
     where r.salesperson_id is null and r.from_month <= v_month
     order by r.from_month desc, r.created_at desc, r.id desc
     limit 1
  ), rated as (
    select l.id, l.earns,
           case when l.earns then coalesce(mine.usd_per_box, usual.usd_per_box, 0) else 0 end as usd_per_box,
           -- the step is one thing: the limit and what comes after it, from the same row
           case when l.earns then coalesce(mine.first_boxes, usual.first_boxes) end as first_boxes,
           case when l.earns then case when mine.first_boxes is null then usual.usd_after else mine.usd_after end end as usd_after,
           case when l.earns then coalesce(mine.own_percent, usual.own_percent, 0) else 0 end as own_percent,
           case when l.earns then coalesce(mine.shared_percent, usual.shared_percent, 0) else 0 end as shared_percent
      from listed l
      left join usual on true
      left join lateral (
        select r.usd_per_box, r.first_boxes, r.usd_after, r.own_percent, r.shared_percent
          from public.pay_rates r
         where r.salesperson_id = l.id and r.from_month <= v_month
         order by r.from_month desc, r.created_at desc, r.id desc
         limit 1
      ) mine on true
  )
  select p.id, p.full_name, p.role, p.active, r.earns, coalesce(s.orders, 0),
         coalesce(s.own_boxes, 0), coalesce(s.shared_boxes, 0), coalesce(s.counted_boxes, 0),
         coalesce(s.own_usd, 0), coalesce(s.shared_usd, 0), coalesce(s.own_khr, 0), coalesce(s.shared_khr, 0),
         r.usd_per_box, r.first_boxes, r.usd_after, r.own_percent, r.shared_percent,
         round(coalesce(least(s.counted_boxes, coalesce(r.first_boxes, s.counted_boxes)) * r.usd_per_box
                        + greatest(s.counted_boxes - coalesce(r.first_boxes, s.counted_boxes), 0) * coalesce(r.usd_after, 0)
                        + s.own_usd * r.own_percent / 100 + s.shared_usd * r.shared_percent / 100, 0), 2),
         round(coalesce(s.own_khr * r.own_percent / 100 + s.shared_khr * r.shared_percent / 100, 0))
    from rated r
    join public.profiles p on p.id = r.id
    left join sums s on s.salesperson_id = r.id and s.earns = r.earns
   order by r.earns desc, p.full_name, p.id;
end $$;

-- As in 20261228210000; it also keeps the step and the full boxes.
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

  insert into public.pay_statements (salesperson_id, month, own_boxes, shared_boxes, counted_boxes, own_usd, shared_usd, own_khr, shared_khr,
                                     usd_per_box, first_boxes, usd_after, own_percent, shared_percent, pay_usd, pay_khr, paid_by)
  values (p_salesperson_id, v_month, v_pay.own_boxes, v_pay.shared_boxes, v_pay.counted_boxes, v_pay.own_usd, v_pay.shared_usd, v_pay.own_khr, v_pay.shared_khr,
          v_pay.usd_per_box, v_pay.first_boxes, v_pay.usd_after, v_pay.own_percent, v_pay.shared_percent, v_pay.pay_usd, v_pay.pay_khr, public.current_user_id())
  on conflict (salesperson_id, month) where voided_at is null do nothing
  returning id into v_id;
  if v_id is null then                                   -- two clicks at the same moment
    raise exception 'This month is already marked as paid';
  end if;
  return v_id;
end $$;

revoke execute on function public.sales_pay(date) from public, anonymous;
grant execute on function public.sales_pay(date) to authenticated;
