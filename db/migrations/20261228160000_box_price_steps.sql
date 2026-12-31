-- =====================================================================
-- Phase 8b, part A: the owner's prices (PLAN2 Phase 8b, Zeph's decisions of
-- 28 Dec 2026).
--
-- 1. products.boxes_only: no price for a single piece. The product is sold in
--    its box sizes; one piece can still be a free sample.
-- 2. product_box_tiers: a box size gets cheaper from a number of boxes
--    ("from 21 boxes: $96 each"). The price of the highest step reached counts
--    for every box of the line, so 51 boxes can cost less than 50: that is how
--    her list works. Steps are switched off, never deleted.
-- 3. order_items_before_write(), as in 20261223150000 except:
--    - a boxes_only product is refused in single pieces (free samples are fine);
--    - the price of a box follows the number of boxes on the line, also when
--      the quantity of a draft line changes;
--    - one line per product and box size, so the step always sees all the
--      boxes (free samples and typed prices stay apart). The order screen adds
--      equal lines together before it saves;
--    - a boxes_only product whose box has no price is refused, never sold at 0.
-- create_order() and confirm_order() stay as they are.
-- =====================================================================

-- ----- 1. sold in boxes only --------------------------------------------
-- (products has table-wide insert and update grants: the column is covered)
alter table public.products
  add column boxes_only boolean not null default false,
  add constraint products_boxes_only_pieces check (not boxes_only or unit = 'unit');

-- ----- 2. lower box prices from a number of boxes -------------------------
create table public.product_box_tiers (
  id uuid primary key default gen_random_uuid(),
  box_id uuid not null references public.product_boxes,
  min_boxes integer not null check (min_boxes between 2 and 100000),
  box_price numeric(14,2) not null check (box_price > 0),   -- each box, in the product's currency
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (box_id, min_boxes)
);

create trigger product_box_tiers_set_updated_at
  before update on public.product_box_tiers
  for each row execute function public.set_updated_at();
create trigger product_box_tiers_no_delete
  before delete on public.product_box_tiers
  for each row execute function public.prevent_delete();
create trigger audit_product_box_tiers
  after insert or update or delete on public.product_box_tiers
  for each row execute function public.audit_trigger();

alter table public.product_box_tiers enable row level security;
create policy product_box_tiers_select on public.product_box_tiers for select to authenticated
  using ((select public.is_role('owner','manager','staff_sales','staff_ops','customer')));
create policy product_box_tiers_insert on public.product_box_tiers for insert to authenticated
  with check ((select public.is_role('owner','manager')));
create policy product_box_tiers_update on public.product_box_tiers for update to authenticated
  using ((select public.is_role('owner','manager')))
  with check ((select public.is_role('owner','manager')));

grant select on public.product_box_tiers to authenticated;
grant insert (box_id, min_boxes, box_price, active), update (box_price, active) on public.product_box_tiers to authenticated;

-- ----- 3. order lines ------------------------------------------------------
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
  v_price   numeric;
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
  elsif v_product.boxes_only and not new.is_sample then
    raise exception '% is sold in boxes only', v_product.name_en;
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

  -- the price per pack, never taken from the client: 0 for a sample, the typed
  -- price, the box price for this many boxes, or the pieces at the piece price
  -- (converted at the order's rate)
  if tg_op = 'INSERT'
     or new.product_id is distinct from old.product_id
     or new.pack_size is distinct from old.pack_size
     or new.is_sample is distinct from old.is_sample
     or new.price_override is distinct from old.price_override
     or (new.pack_size > 1 and new.qty is distinct from old.qty) then
    if new.is_sample then
      new.unit_price := 0;
    elsif new.price_override is not null then
      new.unit_price := new.price_override;               -- typed in the order's currency
    else
      if new.pack_size > 1 then
        -- all the boxes of one size on one line, so the step below counts them all
        if exists (select 1 from public.order_items i
                    where i.order_id = new.order_id and i.product_id = new.product_id
                      and i.pack_size = new.pack_size and i.id <> new.id
                      and not i.is_sample and i.price_override is null) then
          raise exception '% is already on this order in boxes of %: change that line''s quantity', v_product.name_en, new.pack_size;
        end if;
        select t.box_price into v_price
          from public.product_box_tiers t
         where t.box_id = v_box.id and t.active and t.min_boxes <= new.qty
         order by t.min_boxes desc
         limit 1;
        v_price := coalesce(v_price, v_box.box_price);
        if v_price is null and v_product.boxes_only then
          raise exception '% has no price for a box of %', v_product.name_en, new.pack_size;
        end if;
      end if;
      if v_price is not null then
        new.unit_price := public.convert_price(v_price, v_product.currency, v_order.currency, v_order.khr_per_usd, v_product.name_en);
      else
        v_piece := public.convert_price(v_product.sell_price, v_product.currency, v_order.currency, v_order.khr_per_usd, v_product.name_en);
        new.unit_price := v_piece * new.pack_size;
      end if;
    end if;
  else
    new.unit_price := old.unit_price;
  end if;
  return new;
end $$;

revoke execute on function public.order_items_before_write() from public, anonymous, authenticated;
