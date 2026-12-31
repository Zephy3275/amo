-- =====================================================================
-- Phase 8d, 5: every bottle counts for sales pay (Zeph, 31 Dec 2026).
--
-- Since 20261231130000 only full boxes of 24 were paid, so whoever had 23
-- bottles left at the end of a month got nothing for them. Now a part of a box
-- pays that part of the rate: at $3 a box, 23 bottles pay 23/24 of it, $2.88,
-- and nothing is left over when a month ends.
--
-- 1. sales_pay(): counted_boxes are all boxes with their parts, own and shared
--    together, and all of them are paid. The step stays: at a limit of 10
--    boxes, the 10.5th box pays 10 at the first rate and half a one at the other.
-- 2. pay_statements.counted_boxes keeps the parts too.
--
-- Everything else is as in 20261231130000: what counts as a sale, who gets
-- which part, and the rates the owner types.
-- =====================================================================

-- ----- 2. paid months -------------------------------------------------------------
alter table public.pay_statements alter column counted_boxes type numeric(20,6);

-- ----- 1. the calculation -------------------------------------------------------------
-- counted_boxes is no whole number any more, so the function is made anew.
drop function public.sales_pay(date);
create function public.sales_pay(p_month date)
returns table (
  salesperson_id uuid, full_name text, role public.user_role, active boolean, earns boolean, orders integer,
  own_boxes numeric, shared_boxes numeric, counted_boxes numeric,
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
           sum(x.boxes) as boxes,                            -- exact: the pay is worked out from it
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
         -- rounded once they are added up: three thirds of a box are one box, not 0.999...
         coalesce(s.own_boxes, 0), coalesce(s.shared_boxes, 0), coalesce(round(s.boxes, 6), 0),
         coalesce(s.own_usd, 0), coalesce(s.shared_usd, 0), coalesce(s.own_khr, 0), coalesce(s.shared_khr, 0),
         r.usd_per_box, r.first_boxes, r.usd_after, r.own_percent, r.shared_percent,
         -- to 9 decimals first: 23/24 of a box at $3 are $2.875 (so $2.88), not $2.87499...
         round(round(coalesce(least(s.boxes, coalesce(r.first_boxes, s.boxes)) * r.usd_per_box
                              + greatest(s.boxes - coalesce(r.first_boxes, s.boxes), 0) * coalesce(r.usd_after, 0)
                              + s.own_usd * r.own_percent / 100 + s.shared_usd * r.shared_percent / 100, 0), 9), 2),
         round(coalesce(s.own_khr * r.own_percent / 100 + s.shared_khr * r.shared_percent / 100, 0))
    from rated r
    join public.profiles p on p.id = r.id
    left join sums s on s.salesperson_id = r.id and s.earns = r.earns
   order by r.earns desc, p.full_name, p.id;
end $$;

revoke execute on function public.sales_pay(date) from public, anonymous;
grant execute on function public.sales_pay(date) to authenticated;
