-- =====================================================================
-- Phase 7c: orders the way AMO sells (PLAN2 Phase 7c; the owner's answers of
-- 22 Dec 2026, and the PLAN2 §9 defaults where she hasn't decided yet).
--
-- 1. Products: pack_litres (litres in one piece, for reports) and
--    price_varies ("price changes often", e.g. barrels: an owner or manager
--    may set the price on each order). product_boxes: the box sizes a
--    product is sold in (6, 8, 24 bottles, ...), each with an optional box
--    price; without one, a box costs its bottles at the bottle price.
-- 2. Order lines: pack_size (1 = single pieces; 6, 8, 24 = boxes of that
--    many), is_sample (a free sample: price 0, on the order and invoice,
--    counted apart), price_override (the price typed for a "price changes
--    often" product; owner or manager only). unit_price is still set by the
--    database only: per pack, from the product (converted at the order's
--    rate), the box price, the typed price, or 0 for a sample.
-- 3. Customers: area and salesperson (sales areas). A customer added by a
--    salesperson is theirs; only an owner or manager gives a customer to
--    someone else. Everyone still sees every customer and order.
-- 4. confirm_order(): when stock is tracked, it leaves in pieces (packs x
--    pack size).
-- 5. order_balances: litres and units count what was sold (samples apart,
--    units in pieces); new columns boxes and samples at the end.
-- =====================================================================

-- ----- 1. products and their boxes -------------------------------------
alter table public.products
  add column pack_litres numeric(10,3) check (pack_litres is null or pack_litres > 0),
  add column price_varies boolean not null default false;

create table public.product_boxes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products,
  bottles integer not null check (bottles between 2 and 1000),
  box_price numeric(14,2) check (box_price is null or box_price >= 0),   -- in the product's currency
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (product_id, bottles)
);

create or replace function public.product_boxes_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.product_id <> old.product_id then
    raise exception 'A box size cannot be moved to another product';
  end if;
  if not exists (select 1 from public.products p where p.id = new.product_id and p.unit = 'unit') then
    raise exception 'Only products sold by the piece have boxes';
  end if;
  return new;
end $$;

create trigger product_boxes_before_write
  before insert or update on public.product_boxes
  for each row execute function public.product_boxes_before_write();
create trigger product_boxes_set_updated_at
  before update on public.product_boxes
  for each row execute function public.set_updated_at();
create trigger product_boxes_no_delete
  before delete on public.product_boxes
  for each row execute function public.prevent_delete();
create trigger audit_product_boxes
  after insert or update or delete on public.product_boxes
  for each row execute function public.audit_trigger();

alter table public.product_boxes enable row level security;
create policy product_boxes_select on public.product_boxes for select to authenticated
  using ((select public.is_role('owner','manager','staff_sales','staff_ops','customer')));
create policy product_boxes_insert on public.product_boxes for insert to authenticated
  with check ((select public.is_role('owner','manager')));
create policy product_boxes_update on public.product_boxes for update to authenticated
  using ((select public.is_role('owner','manager')))
  with check ((select public.is_role('owner','manager')));

grant select on public.product_boxes to authenticated;
grant insert (product_id, bottles, box_price, active), update (box_price, active) on public.product_boxes to authenticated;

-- Internal: a price in another currency at the order's rate (same rules as
-- since 14 Dec: to riel = whole riel, to dollars = 6 decimals).
create or replace function public.convert_price(p_amount numeric, p_from public.currency_code, p_to public.currency_code, p_rate numeric, p_what text)
returns numeric
language plpgsql stable
set search_path = public
as $$
begin
  if p_from = p_to then
    return p_amount;
  end if;
  if p_rate is null then
    raise exception '% is priced in %; set the exchange rate (Products page) to sell it in %', p_what, p_from, p_to;
  end if;
  if p_to = 'KHR' then
    return round(p_amount * p_rate);
  end if;
  return round(p_amount / p_rate, 6);
end $$;

-- ----- 2. order lines: packs, samples, typed prices ---------------------
alter table public.order_items
  add column pack_size integer not null default 1 check (pack_size >= 1),
  add column is_sample boolean not null default false,
  add column price_override numeric(18,6) check (price_override is null or price_override > 0);

grant insert (pack_size, is_sample, price_override), update (pack_size, is_sample, price_override)
  on public.order_items to authenticated;

create or replace function public.order_items_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_order   public.orders%rowtype;
  v_product public.products%rowtype;
  v_tank    public.tanks%rowtype;
  v_box     public.product_boxes%rowtype;
  v_piece   numeric;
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
      if public.stock_tracked() then
        raise exception 'Choose a tank for % (sold by the litre)', v_product.name_en;
      end if;
    else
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
    end if;
  else
    if new.tank_id is not null then
      raise exception '% is packaged; do not choose a tank', v_product.name_en;
    end if;
    if new.qty <> trunc(new.qty) then
      raise exception 'Packaged quantities must be whole units';
    end if;
  end if;

  -- a pack is single pieces, or one of the product's box sizes
  if new.pack_size > 1 then
    if v_product.unit = 'L' then
      raise exception '% is sold by the litre; it has no boxes', v_product.name_en;
    end if;
    select * into v_box from public.product_boxes b
     where b.product_id = new.product_id and b.bottles = new.pack_size and b.active;
    if not found then
      raise exception '% is not sold in boxes of %', v_product.name_en, new.pack_size;
    end if;
  end if;

  -- a typed price: only for "price changes often" products, set by an owner or manager
  if new.price_override is not null then
    if not v_product.price_varies then
      raise exception 'The price of % comes from the product list', v_product.name_en;
    end if;
    if auth.uid() is not null
       and (tg_op = 'INSERT' or new.price_override is distinct from old.price_override)
       and not public.is_role('owner', 'manager') then
      raise exception 'Only an owner or manager can set the price of %', v_product.name_en using errcode = '42501';
    end if;
  end if;

  -- the price per pack, never taken from the client: from the product
  -- (converted at the order's rate), the box price, the typed price, or 0
  if tg_op = 'INSERT'
     or new.product_id is distinct from old.product_id
     or new.pack_size is distinct from old.pack_size
     or new.is_sample is distinct from old.is_sample
     or new.price_override is distinct from old.price_override then
    if new.is_sample then
      new.unit_price := 0;
    elsif new.price_override is not null then
      new.unit_price := new.price_override;               -- typed in the order's currency
    elsif new.pack_size > 1 and v_box.box_price is not null then
      new.unit_price := public.convert_price(v_box.box_price, v_product.currency, v_order.currency, v_order.khr_per_usd, v_product.name_en);
    else
      v_piece := public.convert_price(v_product.sell_price, v_product.currency, v_order.currency, v_order.khr_per_usd, v_product.name_en);
      new.unit_price := v_piece * new.pack_size;
    end if;
  else
    new.unit_price := old.unit_price;
  end if;
  return new;
end $$;

-- create_order(): the lines may carry pack_size, is_sample and price
create or replace function public.create_order(
  p_customer_id uuid,
  p_facility_id uuid,
  p_currency public.currency_code,
  p_items jsonb,
  p_discount numeric default 0,
  p_notes text default null,
  p_confirm boolean default false
)
returns uuid
language plpgsql security invoker
set search_path = public
as $$
declare
  v_order_id uuid;
  v_item jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one line';
  end if;

  insert into public.orders (customer_id, facility_id, currency, discount, notes)
  values (p_customer_id, p_facility_id, p_currency, coalesce(p_discount, 0), nullif(trim(p_notes), ''))
  returning id into v_order_id;

  for v_item in select value from jsonb_array_elements(p_items) loop
    insert into public.order_items (order_id, product_id, tank_id, qty, pack_size, is_sample, price_override)
    values (v_order_id,
            (v_item ->> 'product_id')::uuid,
            nullif(v_item ->> 'tank_id', '')::uuid,
            (v_item ->> 'qty')::numeric,
            coalesce(nullif(v_item ->> 'pack_size', '')::integer, 1),
            coalesce((v_item ->> 'is_sample')::boolean, false),
            nullif(v_item ->> 'price', '')::numeric);
  end loop;

  if p_confirm then
    perform public.confirm_order(v_order_id);
  end if;
  return v_order_id;
end $$;

-- ----- 3. customers: area and salesperson ------------------------------
alter table public.customers
  add column area text check (area is null or length(area) <= 120),
  add column salesperson_id uuid references public.profiles;

grant insert (area, salesperson_id), update (area, salesperson_id) on public.customers to authenticated;

create or replace function public.customers_salesperson_rule()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and public.is_role('staff_sales') then
    if tg_op = 'INSERT' and new.salesperson_id is null then
      new.salesperson_id := auth.uid();                 -- a salesperson's new customer is theirs
    elsif new.salesperson_id is distinct from auth.uid()
          and (tg_op = 'INSERT' or new.salesperson_id is distinct from old.salesperson_id) then
      raise exception 'Only an owner or manager can give a customer to another salesperson' using errcode = '42501';
    end if;
  end if;
  if new.salesperson_id is not null
     and (tg_op = 'INSERT' or new.salesperson_id is distinct from old.salesperson_id)
     and not exists (select 1 from public.profiles p
                      where p.id = new.salesperson_id and p.active and p.role in ('owner', 'manager', 'staff_sales')) then
    raise exception 'Choose an active salesperson';
  end if;
  return new;
end $$;

create trigger customers_salesperson_rule
  before insert or update of salesperson_id on public.customers
  for each row execute function public.customers_salesperson_rule();

-- ----- 4. confirm: stock leaves in pieces ---------------------------------
create or replace function public.confirm_order(p_order_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_terms int;
  v_total numeric(14,2);
  v_item  record;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if not (public.is_role('owner','manager')
          or (public.is_role('staff_sales') and v_order.facility_id = public.current_facility_id())) then
    raise exception 'You are not allowed to confirm this order' using errcode = '42501';
  end if;
  if v_order.status <> 'draft' then
    raise exception 'Order % is already %', v_order.code, v_order.status;
  end if;
  if not exists (select 1 from public.order_items where order_id = p_order_id) then
    raise exception 'Add at least one line before confirming';
  end if;
  select coalesce(sum(line_total), 0) - v_order.discount into v_total
    from public.order_items where order_id = p_order_id;
  if v_total < 0 then
    raise exception 'The discount is larger than the order subtotal';
  end if;
  select terms_days into v_terms from public.customers where id = v_order.customer_id;

  update public.orders
     set status = 'confirmed',
         confirmed_at = now(),
         due_date = coalesce(v_order.due_date, public.today_kh() + coalesce(v_terms, 0))
   where id = p_order_id;

  if public.stock_tracked() then
    for v_item in
      select i.product_id, i.tank_id, i.qty * i.pack_size as qty
        from public.order_items i
       where i.order_id = p_order_id
       order by i.id
    loop
      insert into public.stock_movements (type, product_id, from_tank_id, facility_id, qty, reason, order_id, created_by)
      values ('OUT', v_item.product_id, v_item.tank_id, v_order.facility_id, v_item.qty,
              'Sale ' || v_order.code, p_order_id, auth.uid());
    end loop;
  end if;
end $$;

-- ----- 5. order_balances: sold litres and pieces, boxes, samples --------
create or replace view public.order_balances with (security_invoker = true) as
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
  o.khr_per_usd,
  coalesce(li.boxes, 0)::numeric(14,1)              as boxes,
  coalesce(li.samples, 0)::numeric(14,1)            as samples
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
  select sum(case when pr.unit = 'L' and not i.is_sample then i.qty else 0 end)                 as litres,
         sum(case when pr.unit = 'unit' and not i.is_sample then i.qty * i.pack_size else 0 end) as units,
         sum(case when i.pack_size > 1 and not i.is_sample then i.qty else 0 end)              as boxes,
         sum(case when i.is_sample then i.qty * i.pack_size else 0 end)                         as samples
    from public.order_items i
    join public.products pr on pr.id = i.product_id
   where i.order_id = o.id
) li on true;

-- ----- privileges -----------------------------------------------------
revoke execute on function public.convert_price(numeric, public.currency_code, public.currency_code, numeric, text) from public, anonymous, authenticated;
revoke execute on function public.product_boxes_before_write() from public, anonymous, authenticated;
revoke execute on function public.customers_salesperson_rule() from public, anonymous, authenticated;
