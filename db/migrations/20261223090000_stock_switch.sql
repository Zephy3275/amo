-- =====================================================================
-- Phase 7b: orders without stock, tanks or facilities (PLAN2 Phase 7b,
-- decided by Zeph on 20 Dec 2026; confirmed 22 Dec: the owner sells
-- nothing by the litre and has not counted her stock).
--
-- 1. public.app_settings: one row of switches, read by every internal
--    role, changed only by the owner, audited, never deleted.
--    - track_stock: whether confirming an order takes the stock out (OUT
--      movements, refused when there isn't enough) and whether a litre line
--      needs a tank. A database that already holds stock movements (the
--      development branch with its demo history) keeps tracking on, so
--      nothing changes there until someone switches it off; a new database
--      (production) starts with it off.
--    - default_facility_id: where owner and manager orders go when no
--      facility is given (NULL: the first active facility by code).
-- 2. order_facility_id(): the facility an order gets when none is given:
--    a staff member's own facility, else the default above.
-- 3. orders_before_insert(): fills that facility in. BEFORE triggers run
--    before the NOT NULL check and the row-level policies, which still
--    apply: sales cannot create orders for another facility.
-- 4. order_items_before_write(): a litre line needs a tank only while
--    tracking is on. A tank, when given, is still checked.
-- 5. confirm_order(): moves stock only while tracking is on.
-- cancel_order() needs no change: it reverses the order's OUT movements,
-- and an order confirmed while tracking was off has none.
--
-- To track stock again later: update app_settings set track_stock = true
-- (owner), after a stock count; see the README.
-- =====================================================================

-- ----- 1. settings ----------------------------------------------------
create table public.app_settings (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),   -- one row only
  track_stock boolean not null default false,
  default_facility_id uuid references public.facilities,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (track_stock)
values (exists (select 1 from public.stock_movements));

create trigger app_settings_set_updated_at
  before update on public.app_settings
  for each row execute function public.set_updated_at();
create trigger app_settings_no_delete
  before delete on public.app_settings
  for each row execute function public.prevent_delete();
create trigger audit_app_settings
  after insert or update or delete on public.app_settings
  for each row execute function public.audit_trigger();

alter table public.app_settings enable row level security;
create policy app_settings_select on public.app_settings for select to authenticated
  using ((select public.is_role('owner','manager','staff_sales','staff_ops')));
create policy app_settings_update on public.app_settings for update to authenticated
  using ((select public.is_role('owner')))
  with check ((select public.is_role('owner')));

grant select on public.app_settings to authenticated;
grant update (track_stock, default_facility_id) on public.app_settings to authenticated;

-- Internal: is stock tracked? (false if the settings row were ever missing)
create or replace function public.stock_tracked()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select s.track_stock from public.app_settings s limit 1), false)
$$;

-- ----- 2. the facility an order gets when none is given -----------------
create or replace function public.order_facility_id()
returns uuid
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    public.current_facility_id(),
    (select f.id
       from public.app_settings s
       join public.facilities f on f.id = s.default_facility_id
      where f.active
      limit 1),
    (select f.id from public.facilities f where f.active order by f.code limit 1)
  )
$$;

-- ----- 3. orders: fill in the facility ---------------------------------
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
  -- the order screen no longer asks for a facility (Phase 7b)
  if new.facility_id is null then
    new.facility_id := public.order_facility_id();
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

-- ----- 4. order lines: a tank only while stock is tracked ---------------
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

-- ----- 5. confirm: stock moves only while tracked -----------------------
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
      select i.product_id, i.tank_id, i.qty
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

-- ----- privileges -----------------------------------------------------
revoke execute on function public.stock_tracked() from public, anonymous, authenticated;
revoke execute on function public.order_facility_id() from public, anonymous;
grant execute on function public.order_facility_id() to authenticated;
