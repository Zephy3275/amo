-- =====================================================================
-- Sell every product in both currencies (decided 14 Dec 2026).
--
-- A product keeps one price, in its own currency. The owner or manager
-- records the riel-per-dollar rate; each order keeps the rate in force when
-- it was created, and a line whose product is priced in the other currency
-- gets its price converted at that rate when it is copied onto the line:
--   to riel:    whole riel                 (USD price x rate)
--   to dollars: 6 decimals per unit/litre  (KHR price / rate), so a
--               10,000 L line stays exact to the cent.
-- Totals stay per currency; KHR and USD are still never added together.
-- =====================================================================

-- ----- the rate ledger (rows are only ever added) ---------------------
create table public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  khr_per_usd numeric(12,2) not null
    check (khr_per_usd between 1000 and 10000),   -- catches typos like 41 or 41000
  note text,
  created_by uuid not null default auth.uid() references public.profiles,
  created_at timestamptz not null default now()
);
create index exchange_rates_created_at_idx on public.exchange_rates (created_at desc);

alter table public.exchange_rates enable row level security;
create policy exchange_rates_select on public.exchange_rates for select to authenticated
  using ((select public.is_role('owner','manager','staff_sales','staff_ops')));
create policy exchange_rates_insert on public.exchange_rates for insert to authenticated
  with check ((select public.is_role('owner','manager')));

create trigger audit_exchange_rates after insert or update or delete on public.exchange_rates
  for each row execute function public.audit_trigger();

-- The latest rate, or NULL before anyone has set one. Internal.
create or replace function public.current_khr_per_usd()
returns numeric
language sql stable security definer
set search_path = public
as $$
  select r.khr_per_usd from public.exchange_rates r order by r.created_at desc, r.id desc limit 1
$$;

-- ----- each order keeps its rate --------------------------------------
alter table public.orders add column khr_per_usd numeric(12,2);

create or replace function public.orders_before_insert()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.code is null or new.code = '' then
    new.code := 'ORD-' || to_char(public.today_kh(), 'YYYY') || '-'
                || lpad(nextval('public.order_code_seq')::text, 5, '0');
  end if;
  -- signed-in users always create drafts as themselves at today's rate; the
  -- owner connection (seed scripts, auth.uid() is null) may set historical values
  if auth.uid() is not null then
    new.created_by := auth.uid();
    new.status := 'draft';
    new.confirmed_at := null;
    new.created_at := now();
    new.khr_per_usd := public.current_khr_per_usd();
  else
    new.khr_per_usd := coalesce(new.khr_per_usd, public.current_khr_per_usd());
  end if;
  if new.discount < 0 then
    raise exception 'Discount cannot be negative';
  end if;
  if not exists (select 1 from public.customers c where c.id = new.customer_id and c.active) then
    raise exception 'Customer is inactive or does not exist';
  end if;
  if not exists (select 1 from public.facilities f where f.id = new.facility_id and f.active) then
    raise exception 'Facility is inactive or does not exist';
  end if;
  return new;
end $$;

-- ----- line prices: more precision, converted when needed -------------
-- unit_price feeds the generated line_total, which the order views read:
-- drop the views and line_total, widen unit_price, then rebuild all three.
drop view public.order_balances;
drop view public.order_totals;
alter table public.order_items drop column line_total;
alter table public.order_items alter column unit_price type numeric(18,6);
alter table public.order_items
  add column line_total numeric(14,2) generated always as (round(qty * unit_price, 2)) stored;

create or replace function public.order_items_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_order   public.orders%rowtype;
  v_product public.products%rowtype;
  v_tank    public.tanks%rowtype;
begin
  if tg_op = 'DELETE' then
    select * into v_order from public.orders where id = old.order_id;
    if found and v_order.status <> 'draft' then
      raise exception 'Order % is %; lines can only be removed from drafts', v_order.code, v_order.status;
    end if;
    return old;
  end if;

  select * into v_order from public.orders where id = new.order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status <> 'draft' then
    raise exception 'Order % is %; lines can only be changed on drafts', v_order.code, v_order.status;
  end if;
  if tg_op = 'UPDATE' and new.order_id <> old.order_id then
    raise exception 'A line cannot be moved to another order';
  end if;

  select * into v_product from public.products where id = new.product_id;
  if not found or not v_product.active then
    raise exception 'Product is not available';
  end if;

  if v_product.unit = 'L' then
    if new.tank_id is null then
      raise exception 'Choose a tank for % (sold by the litre)', v_product.name_en;
    end if;
    select * into v_tank from public.tanks where id = new.tank_id;
    if not found or not v_tank.active then
      raise exception 'Tank is not available';
    end if;
    if v_tank.facility_id <> v_order.facility_id then
      raise exception 'Tank % is not at this order''s facility', v_tank.code;
    end if;
    if v_tank.product_id is not null and v_tank.product_id <> new.product_id then
      raise exception 'Tank % holds a different product', v_tank.code;
    end if;
  else
    if new.tank_id is not null then
      raise exception '% is packaged; do not choose a tank', v_product.name_en;
    end if;
    if new.qty <> trunc(new.qty) then
      raise exception 'Packaged quantities must be whole units';
    end if;
  end if;

  -- the price is always copied from the product, never taken from the client,
  -- and converted at the order's rate when the product is priced in the other currency
  if tg_op = 'INSERT' or new.product_id is distinct from old.product_id then
    if v_product.currency = v_order.currency then
      new.unit_price := v_product.sell_price;
    elsif v_order.khr_per_usd is null then
      raise exception '% is priced in %; set the exchange rate (Products page) to sell it in %',
        v_product.name_en, v_product.currency, v_order.currency;
    elsif v_order.currency = 'KHR' then
      new.unit_price := round(v_product.sell_price * v_order.khr_per_usd);
    else
      new.unit_price := round(v_product.sell_price / v_order.khr_per_usd, 6);
    end if;
  else
    new.unit_price := old.unit_price;
  end if;
  return new;
end $$;

create view public.order_totals with (security_invoker = true) as
select
  o.id as order_id,
  coalesce(sum(i.line_total), 0)::numeric(14,2)              as subtotal,
  o.discount,
  (coalesce(sum(i.line_total), 0) - o.discount)::numeric(14,2) as total
from public.orders o
left join public.order_items i on i.order_id = o.id
group by o.id;

create view public.order_balances with (security_invoker = true) as
select
  o.id            as order_id,
  o.code,
  o.status,
  o.currency,
  o.customer_id,
  c.name          as customer_name,
  c.phone         as customer_phone,
  o.facility_id,
  f.code          as facility_code,
  f.name          as facility_name,
  o.created_by,
  o.created_at,
  o.confirmed_at,
  o.due_date,
  o.notes,
  t.subtotal,
  t.discount,
  t.total,
  coalesce(pay.paid, 0)::numeric(14,2)              as paid,
  (t.total - coalesce(pay.paid, 0))::numeric(14,2)  as balance,
  pay.last_paid_at,
  coalesce(li.litres, 0)::numeric(14,1)             as litres,
  coalesce(li.units, 0)::numeric(14,1)              as units,
  case
    when o.status in ('draft','cancelled') then null
    when t.total - coalesce(pay.paid, 0) <= 0 then 'paid'
    when o.due_date < public.today_kh() then 'overdue'
    when coalesce(pay.paid, 0) > 0 then 'partial'
    else 'unpaid'
  end as payment_status,
  case
    when o.status in ('confirmed','delivered')
     and t.total - coalesce(pay.paid, 0) > 0
     and o.due_date < public.today_kh()
    then public.today_kh() - o.due_date
    else 0
  end as days_overdue,
  o.khr_per_usd
from public.orders o
join public.order_totals t on t.order_id = o.id
left join public.customers c on c.id = o.customer_id
left join public.facilities f on f.id = o.facility_id
left join lateral (
  select sum(p.amount) as paid, max(p.paid_at) as last_paid_at
    from public.payments p
   where p.order_id = o.id and p.voided_at is null
) pay on true
left join lateral (
  select sum(case when pr.unit = 'L' then i.qty else 0 end)    as litres,
         sum(case when pr.unit = 'unit' then i.qty else 0 end) as units
    from public.order_items i
    join public.products pr on pr.id = i.product_id
   where i.order_id = o.id
) li on true;

-- ----- privileges -----------------------------------------------------
grant select on public.order_totals, public.order_balances to authenticated;
grant select on public.exchange_rates to authenticated;
grant insert (khr_per_usd, note) on public.exchange_rates to authenticated;
revoke execute on function public.current_khr_per_usd() from public, anonymous, authenticated;
