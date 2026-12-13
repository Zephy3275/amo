-- =====================================================================
-- OILY Operations System — initial schema (Phase 0)
--
-- Rules enforced here (see PLAN.md §2):
--   * Ledger, not totals: tank levels = SUM(stock_movements), order balance
--     = total - SUM(non-voided payments). No stored "current volume" or
--     "amount paid" columns exist anywhere.
--   * No hard deletes of business records: orders, payments, stock
--     movements and batches cannot be deleted (privileges + triggers).
--   * Security lives in the database: RLS on every table, column-level
--     grants so clients cannot write status / prices / authorship, and
--     state changes go through SECURITY DEFINER RPCs with role checks.
--   * Cost data (product_costs) is readable by the owner only.
--   * Every business table is audited into audit_log.
-- =====================================================================

-- ===== Types =========================================================
create type public.user_role      as enum ('owner','manager','staff_sales','staff_ops','customer');
create type public.currency_code  as enum ('KHR','USD');
create type public.product_unit   as enum ('L','unit');
create type public.movement_type  as enum ('IN','OUT','TRANSFER','ADJUSTMENT');
create type public.order_status   as enum ('draft','confirmed','delivered','cancelled');
create type public.batch_status   as enum ('scheduled','in_progress','completed','cancelled');
create type public.payment_method as enum ('cash','bank_transfer','khqr','cheque','other');

-- ===== People ========================================================
create table public.facilities (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,                -- e.g. PP-REF
  name text not null,
  type text not null check (type in ('storage','blending','refinery','depot')),
  location text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key,                      -- the Neon Auth user id (foreign key added at the end)
  full_name text not null,
  role public.user_role not null default 'staff_sales',
  facility_id uuid references public.facilities,   -- staff are tied to one facility
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  type text not null default 'company' check (type in ('station','company','reseller','retail')),
  -- optional credit fields (used only by Phase 4 credit tools; 0 = no limit)
  credit_limit numeric(14,2) not null default 0,
  credit_currency public.currency_code not null default 'USD',
  terms_days int not null default 0,         -- 0 = due on confirmation
  user_id uuid,                             -- Neon Auth user id, set when customer gets portal login
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ===== Catalogue =====================================================
create table public.products (
  id uuid primary key default gen_random_uuid(),
  sku text unique not null,
  name_en text not null,
  name_km text,
  category text not null,                   -- Diesel, Petrol, Engine, Gear, Brake...
  unit public.product_unit not null,        -- 'L' for bulk, 'unit' for packaged
  sell_price numeric(14,2) not null,
  currency public.currency_code not null default 'USD',
  low_stock_at numeric(14,1) not null default 0,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.product_costs (         -- OWNER ONLY
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products,
  cost_price numeric(14,2) not null,
  currency public.currency_code not null,
  effective_from date not null default current_date
);

create table public.tanks (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,                -- e.g. PP-D01
  name text not null,
  facility_id uuid not null references public.facilities,
  product_id uuid references public.products,
  capacity_l numeric(14,1) not null check (capacity_l > 0),
  low_level_l numeric(14,1) not null default 0,
  active boolean not null default true
);

-- ===== Production & stock ============================================
create table public.production_batches (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,                -- B-2026-001
  facility_id uuid not null references public.facilities,
  product_id uuid not null references public.products,
  output_tank_id uuid references public.tanks,
  target_qty numeric(14,1) not null,
  actual_qty numeric(14,1),
  status public.batch_status not null default 'scheduled',
  scheduled_for date,
  completed_at timestamptz,
  supervisor_id uuid references public.profiles,
  created_at timestamptz not null default now()
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,                -- ORD-2026-00001
  customer_id uuid not null references public.customers,
  facility_id uuid not null references public.facilities,
  status public.order_status not null default 'draft',
  currency public.currency_code not null,
  discount numeric(14,2) not null default 0,
  due_date date,                            -- default: confirmed date + customer.terms_days
  notes text,
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders on delete cascade,
  product_id uuid not null references public.products,
  tank_id uuid references public.tanks,     -- required for bulk (unit = 'L')
  qty numeric(14,1) not null check (qty > 0),
  unit_price numeric(14,2) not null,        -- copied from product at order time (trigger)
  line_total numeric(14,2) generated always as (round(qty * unit_price, 2)) stored
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders,
  amount numeric(14,2) not null check (amount > 0),
  currency public.currency_code not null,   -- must equal orders.currency (trigger)
  method public.payment_method not null,
  reference text,                           -- bank ref / KHQR txn id
  paid_at timestamptz not null default now(),
  received_by uuid not null references public.profiles,
  voided_at timestamptz,
  void_reason text
);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  type public.movement_type not null,
  product_id uuid not null references public.products,
  from_tank_id uuid references public.tanks,
  to_tank_id uuid references public.tanks,
  facility_id uuid not null references public.facilities,
  qty numeric(14,1) not null check (qty > 0),     -- always positive; direction from type/tanks
  reason text,
  order_id uuid references public.orders,
  batch_id uuid references public.production_batches,
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id uuid,
  action text not null,                     -- INSERT / UPDATE / DELETE
  before jsonb,
  after jsonb,
  user_id uuid,
  at timestamptz not null default now()
);

-- ===== Indexes (foreign keys + common filters) =======================
create index profiles_facility_id_idx         on public.profiles (facility_id);
create index customers_user_id_idx            on public.customers (user_id);
create index product_costs_product_idx        on public.product_costs (product_id, effective_from desc);
create index tanks_facility_id_idx            on public.tanks (facility_id);
create index tanks_product_id_idx             on public.tanks (product_id);
create index production_batches_facility_idx  on public.production_batches (facility_id);
create index production_batches_status_idx    on public.production_batches (status);
create index orders_customer_id_idx           on public.orders (customer_id);
create index orders_facility_id_idx           on public.orders (facility_id);
create index orders_status_idx                on public.orders (status);
create index orders_created_at_idx            on public.orders (created_at desc);
create index order_items_order_id_idx         on public.order_items (order_id);
create index order_items_product_id_idx       on public.order_items (product_id);
create index payments_order_id_idx            on public.payments (order_id);
create index payments_paid_at_idx             on public.payments (paid_at desc);
create index stock_movements_from_tank_idx    on public.stock_movements (from_tank_id);
create index stock_movements_to_tank_idx      on public.stock_movements (to_tank_id);
create index stock_movements_product_idx      on public.stock_movements (product_id, facility_id);
create index stock_movements_order_idx        on public.stock_movements (order_id);
create index stock_movements_batch_idx        on public.stock_movements (batch_id);
create index stock_movements_created_at_idx   on public.stock_movements (created_at desc);
create index audit_log_row_idx                on public.audit_log (table_name, row_id);
create index audit_log_at_idx                 on public.audit_log (at desc);

-- Human-readable document numbers
create sequence public.order_code_seq;
create sequence public.batch_code_seq;

-- =====================================================================
-- Helper functions
-- =====================================================================

-- Role of the signed-in user (NULL when signed out or deactivated).
-- Named current_user_role() because CURRENT_ROLE is a reserved SQL keyword.
create or replace function public.current_user_role()
returns public.user_role
language sql stable security definer
set search_path = public
as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.active
$$;

-- Facility of the signed-in staff member (NULL for owner/manager/customer).
create or replace function public.current_facility_id()
returns uuid
language sql stable security definer
set search_path = public
as $$
  select p.facility_id from public.profiles p where p.id = auth.uid() and p.active
$$;

-- True when the signed-in, active user has one of the given roles.
create or replace function public.is_role(variadic p_roles public.user_role[])
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select p.role from public.profiles p where p.id = auth.uid() and p.active) = any (p_roles),
    false
  )
$$;

-- Business "today" in Cambodia (UTC+7), used for due dates and daily KPIs.
create or replace function public.today_kh()
returns date
language sql stable
set search_path = public
as $$
  select (now() at time zone 'Asia/Phnom_Penh')::date
$$;

-- Ledger level of one tank. Internal: used by integrity triggers.
create or replace function public.tank_volume(p_tank_id uuid)
returns numeric
language sql stable security definer
set search_path = public
as $$
  select coalesce(sum(case when m.to_tank_id = p_tank_id then m.qty else -m.qty end), 0)
  from public.stock_movements m
  where m.to_tank_id = p_tank_id or m.from_tank_id = p_tank_id
$$;

-- Ledger stock of a packaged product at one facility. Internal.
create or replace function public.packaged_stock(p_product_id uuid, p_facility_id uuid)
returns numeric
language sql stable security definer
set search_path = public
as $$
  select coalesce(sum(case m.type when 'IN' then m.qty when 'OUT' then -m.qty else 0 end), 0)
  from public.stock_movements m
  where m.product_id = p_product_id
    and m.facility_id = p_facility_id
    and m.from_tank_id is null
    and m.to_tank_id is null
$$;

-- =====================================================================
-- Integrity triggers
-- =====================================================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger products_set_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

-- Business records are never hard-deleted.
create or replace function public.prevent_delete()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '% rows cannot be deleted. Cancel, void or reverse them instead.', tg_table_name
    using errcode = '42501';
end $$;

create trigger orders_no_delete before delete on public.orders
  for each row execute function public.prevent_delete();
create trigger payments_no_delete before delete on public.payments
  for each row execute function public.prevent_delete();
create trigger stock_movements_no_delete before delete on public.stock_movements
  for each row execute function public.prevent_delete();
create trigger production_batches_no_delete before delete on public.production_batches
  for each row execute function public.prevent_delete();

-- Stock movements are an append-only ledger.
create or replace function public.prevent_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '% rows are immutable. Record a reversing entry instead.', tg_table_name
    using errcode = '42501';
end $$;

create trigger stock_movements_no_update before update on public.stock_movements
  for each row execute function public.prevent_update();

-- ----- tanks ---------------------------------------------------------
create or replace function public.tanks_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_level numeric;
begin
  if new.low_level_l < 0 or new.low_level_l > new.capacity_l then
    raise exception 'Low level must be between 0 and the tank capacity';
  end if;
  if tg_op = 'UPDATE' and (
       new.capacity_l is distinct from old.capacity_l
    or new.facility_id is distinct from old.facility_id
    or new.product_id is distinct from old.product_id) then
    v_level := public.tank_volume(old.id);
    if new.capacity_l < v_level then
      raise exception 'Capacity cannot be below the current level of tank % (% L)', old.code, v_level;
    end if;
    if new.facility_id is distinct from old.facility_id and v_level > 0 then
      raise exception 'Empty tank % before moving it to another facility', old.code;
    end if;
    if new.product_id is distinct from old.product_id and new.product_id is not null and v_level > 0 then
      raise exception 'Empty tank % before changing its product', old.code;
    end if;
  end if;
  return new;
end $$;

create trigger tanks_before_write
  before insert or update on public.tanks
  for each row execute function public.tanks_before_write();

-- ----- profiles ------------------------------------------------------
create or replace function public.profiles_before_update()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if old.role = 'owner' and old.active and (new.role <> 'owner' or not new.active) then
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

create trigger profiles_before_update
  before update on public.profiles
  for each row execute function public.profiles_before_update();

-- ----- orders --------------------------------------------------------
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
  -- signed-in users always create drafts as themselves; the service role
  -- (seed scripts, auth.uid() is null) may set historical values
  if auth.uid() is not null then
    new.created_by := auth.uid();
    new.status := 'draft';
    new.confirmed_at := null;
    new.created_at := now();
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

create trigger orders_before_insert
  before insert on public.orders
  for each row execute function public.orders_before_insert();

create or replace function public.orders_before_update()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.discount < 0 then
    raise exception 'Discount cannot be negative';
  end if;
  if old.status <> 'draft' and (
       new.customer_id is distinct from old.customer_id
    or new.facility_id is distinct from old.facility_id
    or new.currency is distinct from old.currency
    or new.discount is distinct from old.discount) then
    raise exception 'Order % is %; only draft orders can be edited', old.code, old.status;
  end if;
  if new.currency is distinct from old.currency
     and exists (select 1 from public.order_items i where i.order_id = old.id) then
    raise exception 'Remove the order lines before changing the currency';
  end if;
  if new.facility_id is distinct from old.facility_id
     and exists (select 1 from public.order_items i where i.order_id = old.id and i.tank_id is not null) then
    raise exception 'Remove the bulk lines before changing the facility';
  end if;
  -- status can only be written by the RPCs (no column grant), but the
  -- transitions are validated for every writer, including the service role
  if new.status is distinct from old.status and not (
       (old.status = 'draft'     and new.status in ('confirmed','cancelled'))
    or (old.status = 'confirmed' and new.status in ('delivered','cancelled'))) then
    raise exception 'Invalid order status change: % -> %', old.status, new.status;
  end if;
  return new;
end $$;

create trigger orders_before_update
  before update on public.orders
  for each row execute function public.orders_before_update();

-- ----- order items ---------------------------------------------------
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
  if v_product.currency <> v_order.currency then
    raise exception '% is priced in %; this order is in %', v_product.name_en, v_product.currency, v_order.currency;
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

  -- the price is always copied from the product, never taken from the client
  if tg_op = 'INSERT' or new.product_id is distinct from old.product_id then
    new.unit_price := v_product.sell_price;
  else
    new.unit_price := old.unit_price;
  end if;
  return new;
end $$;

create trigger order_items_before_write
  before insert or update or delete on public.order_items
  for each row execute function public.order_items_before_write();

-- ----- payments ------------------------------------------------------
create or replace function public.payments_before_insert()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_total numeric(14,2);
  v_paid  numeric(14,2);
begin
  -- lock the order so concurrent payments cannot overpay it
  select * into v_order from public.orders where id = new.order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status not in ('confirmed','delivered') then
    raise exception 'Order % is %; payments can only be recorded on confirmed orders', v_order.code, v_order.status;
  end if;
  new.currency := coalesce(new.currency, v_order.currency);
  if new.currency <> v_order.currency then
    raise exception 'Payment currency (%) must match the order currency (%)', new.currency, v_order.currency;
  end if;
  select coalesce(sum(i.line_total), 0) - v_order.discount into v_total
    from public.order_items i where i.order_id = v_order.id;
  select coalesce(sum(p.amount), 0) into v_paid
    from public.payments p where p.order_id = v_order.id and p.voided_at is null;
  if new.amount > v_total - v_paid then
    raise exception 'Amount exceeds the balance due of % %', to_char(v_total - v_paid, 'FM999,999,999,990.00'), v_order.currency;
  end if;
  if auth.uid() is not null then
    new.received_by := auth.uid();
    new.voided_at := null;
    new.void_reason := null;
    -- only an owner or manager may back-date a payment
    if not public.is_role('owner','manager') then
      new.paid_at := now();
    end if;
    if new.paid_at > now() + interval '5 minutes' then
      raise exception 'Payment date cannot be in the future';
    end if;
  end if;
  return new;
end $$;

create trigger payments_before_insert
  before insert on public.payments
  for each row execute function public.payments_before_insert();

create or replace function public.payments_before_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.order_id    is distinct from old.order_id
  or new.amount      is distinct from old.amount
  or new.currency    is distinct from old.currency
  or new.method      is distinct from old.method
  or new.reference   is distinct from old.reference
  or new.paid_at     is distinct from old.paid_at
  or new.received_by is distinct from old.received_by then
    raise exception 'Payments are immutable. Void it and record a new one.';
  end if;
  if old.voided_at is not null then
    raise exception 'Payment is already voided';
  end if;
  if new.voided_at is not null and coalesce(length(trim(new.void_reason)), 0) < 3 then
    raise exception 'A reason is required to void a payment';
  end if;
  return new;
end $$;

create trigger payments_before_update
  before update on public.payments
  for each row execute function public.payments_before_update();

-- ----- stock movements -----------------------------------------------
create or replace function public.stock_movements_before_insert()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_product public.products%rowtype;
  v_from    public.tanks%rowtype;
  v_to      public.tanks%rowtype;
  v_level   numeric;
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
    new.created_at := now();
  end if;

  select * into v_product from public.products where id = new.product_id;
  if not found then
    raise exception 'Product not found';
  end if;

  -- shape rules
  if v_product.unit = 'unit' then
    if new.from_tank_id is not null or new.to_tank_id is not null then
      raise exception 'Packaged products are not stored in tanks';
    end if;
    if new.type not in ('IN','OUT') then
      raise exception 'Packaged stock supports IN and OUT movements only';
    end if;
    if new.qty <> trunc(new.qty) then
      raise exception 'Packaged quantities must be whole units';
    end if;
    if new.facility_id is null then
      raise exception 'A facility is required for packaged stock';
    end if;
  else
    case new.type
      when 'IN' then
        if new.to_tank_id is null or new.from_tank_id is not null then
          raise exception 'IN needs a destination tank only';
        end if;
      when 'OUT' then
        if new.from_tank_id is null or new.to_tank_id is not null then
          raise exception 'OUT needs a source tank only';
        end if;
      when 'TRANSFER' then
        if new.from_tank_id is null or new.to_tank_id is null then
          raise exception 'TRANSFER needs a source and a destination tank';
        end if;
        if new.from_tank_id = new.to_tank_id then
          raise exception 'Source and destination must be different tanks';
        end if;
      when 'ADJUSTMENT' then
        if (new.from_tank_id is null) = (new.to_tank_id is null) then
          raise exception 'ADJUSTMENT uses exactly one tank: destination for a gain, source for a loss';
        end if;
    end case;
  end if;
  if new.type = 'ADJUSTMENT' and coalesce(length(trim(new.reason)), 0) < 3 then
    raise exception 'Adjustments need a reason';
  end if;

  -- lock the tanks involved in a stable order, then check the levels
  perform 1 from public.tanks t
   where t.id in (new.from_tank_id, new.to_tank_id)
   order by t.id
   for update;

  if new.from_tank_id is not null then
    select * into v_from from public.tanks where id = new.from_tank_id;
    if not found then
      raise exception 'Source tank not found';
    end if;
    if v_from.product_id is not null and v_from.product_id <> new.product_id then
      raise exception 'Tank % holds a different product', v_from.code;
    end if;
    v_level := public.tank_volume(v_from.id);
    if v_level - new.qty < 0 then
      raise exception 'Not enough stock in tank %: % L available, % L requested', v_from.code, v_level, new.qty;
    end if;
    new.facility_id := v_from.facility_id;
  end if;

  if new.to_tank_id is not null then
    select * into v_to from public.tanks where id = new.to_tank_id;
    if not found then
      raise exception 'Destination tank not found';
    end if;
    if not v_to.active then
      raise exception 'Tank % is inactive', v_to.code;
    end if;
    if v_to.product_id is not null and v_to.product_id <> new.product_id then
      raise exception 'Tank % holds a different product', v_to.code;
    end if;
    v_level := public.tank_volume(v_to.id);
    if v_level + new.qty > v_to.capacity_l then
      raise exception 'Tank % would overflow: % L free, % L requested', v_to.code, v_to.capacity_l - v_level, new.qty;
    end if;
    if new.from_tank_id is null then
      new.facility_id := v_to.facility_id;
    end if;
  end if;

  if v_product.unit = 'unit' and new.type = 'OUT' then
    perform 1 from public.products where id = new.product_id for update;
    v_level := public.packaged_stock(new.product_id, new.facility_id);
    if v_level - new.qty < 0 then
      raise exception 'Not enough % at this facility: % available, % requested', v_product.name_en, v_level, new.qty;
    end if;
  end if;
  return new;
end $$;

create trigger stock_movements_before_insert
  before insert on public.stock_movements
  for each row execute function public.stock_movements_before_insert();

-- ----- production batches --------------------------------------------
create or replace function public.production_batches_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_product public.products%rowtype;
  v_tank    public.tanks%rowtype;
begin
  if tg_op = 'INSERT' then
    if new.code is null or new.code = '' then
      new.code := 'B-' || to_char(public.today_kh(), 'YYYY') || '-'
                  || lpad(nextval('public.batch_code_seq')::text, 3, '0');
    end if;
    if auth.uid() is not null then
      new.status := 'scheduled';
      new.actual_qty := null;
      new.completed_at := null;
      new.created_at := now();
    end if;
  else
    if old.status in ('completed','cancelled') and (
         new.target_qty     is distinct from old.target_qty
      or new.output_tank_id is distinct from old.output_tank_id
      or new.product_id     is distinct from old.product_id
      or new.facility_id    is distinct from old.facility_id
      or new.scheduled_for  is distinct from old.scheduled_for) then
      raise exception 'Batch % is %; it can no longer be edited', old.code, old.status;
    end if;
    if new.status is distinct from old.status and not (
         (old.status = 'scheduled'   and new.status in ('in_progress','completed','cancelled'))
      or (old.status = 'in_progress' and new.status in ('completed','cancelled'))) then
      raise exception 'Invalid batch status change: % -> %', old.status, new.status;
    end if;
  end if;

  if new.target_qty <= 0 then
    raise exception 'Target quantity must be greater than zero';
  end if;
  select * into v_product from public.products where id = new.product_id;
  if not found or v_product.unit <> 'L' then
    raise exception 'Production batches are for bulk (litre) products';
  end if;
  if new.output_tank_id is not null then
    select * into v_tank from public.tanks where id = new.output_tank_id;
    if not found or v_tank.facility_id <> new.facility_id then
      raise exception 'The output tank must be at the batch facility';
    end if;
    if v_tank.product_id is not null and v_tank.product_id <> new.product_id then
      raise exception 'Output tank % holds a different product', v_tank.code;
    end if;
  end if;
  return new;
end $$;

create trigger production_batches_before_write
  before insert or update on public.production_batches
  for each row execute function public.production_batches_before_write();

-- =====================================================================
-- Audit: who did what, when
-- =====================================================================
create or replace function public.audit_trigger()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_row_id uuid;
begin
  if tg_op = 'DELETE' then
    v_row_id := old.id;
  else
    v_row_id := new.id;
  end if;
  insert into public.audit_log (table_name, row_id, action, before, after, user_id)
  values (
    tg_table_name,
    v_row_id,
    tg_op,
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end,
    auth.uid()
  );
  return null;
end $$;

create trigger audit_facilities         after insert or update or delete on public.facilities         for each row execute function public.audit_trigger();
create trigger audit_profiles           after insert or update or delete on public.profiles           for each row execute function public.audit_trigger();
create trigger audit_customers          after insert or update or delete on public.customers          for each row execute function public.audit_trigger();
create trigger audit_products           after insert or update or delete on public.products           for each row execute function public.audit_trigger();
create trigger audit_product_costs      after insert or update or delete on public.product_costs      for each row execute function public.audit_trigger();
create trigger audit_tanks              after insert or update or delete on public.tanks              for each row execute function public.audit_trigger();
create trigger audit_production_batches after insert or update or delete on public.production_batches for each row execute function public.audit_trigger();
create trigger audit_orders             after insert or update or delete on public.orders             for each row execute function public.audit_trigger();
create trigger audit_order_items        after insert or update or delete on public.order_items        for each row execute function public.audit_trigger();
create trigger audit_payments           after insert or update or delete on public.payments           for each row execute function public.audit_trigger();
create trigger audit_stock_movements    after insert or update or delete on public.stock_movements    for each row execute function public.audit_trigger();

-- =====================================================================
-- RPCs (state changes). SECURITY DEFINER with explicit role checks.
-- =====================================================================

-- Confirm a draft: status, due date, and one OUT movement per line.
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
end $$;

-- Create an order with its lines in one transaction (optionally confirm it).
-- SECURITY INVOKER: the caller's RLS and column grants apply to the inserts.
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
    insert into public.order_items (order_id, product_id, tank_id, qty)
    values (v_order_id,
            (v_item ->> 'product_id')::uuid,
            nullif(v_item ->> 'tank_id', '')::uuid,
            (v_item ->> 'qty')::numeric);
  end loop;

  if p_confirm then
    perform public.confirm_order(v_order_id);
  end if;
  return v_order_id;
end $$;

-- Cancel an order. Confirmed orders get reversing IN movements.
create or replace function public.cancel_order(p_order_id uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_mv    record;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then
    raise exception 'A reason is required to cancel an order';
  end if;

  if v_order.status = 'draft' then
    if not (public.is_role('owner','manager')
            or (public.is_role('staff_sales') and v_order.facility_id = public.current_facility_id())) then
      raise exception 'You are not allowed to cancel this order' using errcode = '42501';
    end if;
  elsif v_order.status = 'confirmed' then
    if not public.is_role('owner','manager') then
      raise exception 'Only an owner or manager can cancel a confirmed order' using errcode = '42501';
    end if;
    if exists (select 1 from public.payments where order_id = p_order_id and voided_at is null) then
      raise exception 'Void the payments on % before cancelling it', v_order.code;
    end if;
    for v_mv in
      select * from public.stock_movements
       where order_id = p_order_id and type = 'OUT'
       order by created_at
    loop
      insert into public.stock_movements (type, product_id, to_tank_id, facility_id, qty, reason, order_id, created_by)
      values ('IN', v_mv.product_id, v_mv.from_tank_id, v_mv.facility_id, v_mv.qty,
              'Reversal: ' || v_order.code || ' cancelled', p_order_id, auth.uid());
    end loop;
  else
    raise exception 'Order % is % and cannot be cancelled', v_order.code, v_order.status;
  end if;

  update public.orders
     set status = 'cancelled',
         notes = concat_ws(E'\n', nullif(v_order.notes, ''), 'Cancelled: ' || trim(p_reason))
   where id = p_order_id;
end $$;

create or replace function public.mark_order_delivered(p_order_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if not (public.is_role('owner','manager')
          or (public.is_role('staff_sales') and v_order.facility_id = public.current_facility_id())) then
    raise exception 'You are not allowed to update this order' using errcode = '42501';
  end if;
  if v_order.status <> 'confirmed' then
    raise exception 'Only confirmed orders can be marked as delivered';
  end if;
  update public.orders set status = 'delivered' where id = p_order_id;
end $$;

create or replace function public.void_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_role('owner','manager') then
    raise exception 'Only an owner or manager can void payments' using errcode = '42501';
  end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then
    raise exception 'A reason is required to void a payment';
  end if;
  update public.payments
     set voided_at = now(), void_reason = trim(p_reason)
   where id = p_payment_id and voided_at is null;
  if not found then
    raise exception 'Payment not found or already voided';
  end if;
end $$;

create or replace function public.assert_can_run_batch(p_facility_id uuid)
returns void
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.is_role('owner','manager')
          or (public.is_role('staff_ops') and p_facility_id = public.current_facility_id())) then
    raise exception 'You are not allowed to run batches at this facility' using errcode = '42501';
  end if;
end $$;

create or replace function public.start_batch(p_batch_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_batch public.production_batches%rowtype;
begin
  select * into v_batch from public.production_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Batch not found';
  end if;
  perform public.assert_can_run_batch(v_batch.facility_id);
  if v_batch.status <> 'scheduled' then
    raise exception 'Batch % is %', v_batch.code, v_batch.status;
  end if;
  update public.production_batches set status = 'in_progress' where id = p_batch_id;
end $$;

-- Complete a batch and post the produced litres into its output tank.
create or replace function public.complete_batch(p_batch_id uuid, p_actual_qty numeric)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_batch public.production_batches%rowtype;
begin
  select * into v_batch from public.production_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Batch not found';
  end if;
  perform public.assert_can_run_batch(v_batch.facility_id);
  if v_batch.status not in ('scheduled','in_progress') then
    raise exception 'Batch % is %', v_batch.code, v_batch.status;
  end if;
  if p_actual_qty is null or p_actual_qty <= 0 then
    raise exception 'Actual quantity must be greater than zero';
  end if;
  if v_batch.output_tank_id is null then
    raise exception 'Set an output tank before completing batch %', v_batch.code;
  end if;
  update public.production_batches
     set status = 'completed', actual_qty = p_actual_qty, completed_at = now()
   where id = p_batch_id;
  insert into public.stock_movements (type, product_id, to_tank_id, facility_id, qty, reason, batch_id, created_by)
  values ('IN', v_batch.product_id, v_batch.output_tank_id, v_batch.facility_id, p_actual_qty,
          'Production ' || v_batch.code, p_batch_id, auth.uid());
end $$;

create or replace function public.cancel_batch(p_batch_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_batch public.production_batches%rowtype;
begin
  select * into v_batch from public.production_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Batch not found';
  end if;
  perform public.assert_can_run_batch(v_batch.facility_id);
  if v_batch.status not in ('scheduled','in_progress') then
    raise exception 'Batch % is %', v_batch.code, v_batch.status;
  end if;
  update public.production_batches set status = 'cancelled' where id = p_batch_id;
end $$;

-- =====================================================================
-- Derived views (never store these numbers). security_invoker = true so
-- the caller's RLS applies to every underlying table.
-- =====================================================================
create view public.tank_levels with (security_invoker = true) as
select
  t.id            as tank_id,
  t.code,
  t.name,
  t.facility_id,
  f.code          as facility_code,
  f.name          as facility_name,
  t.product_id,
  p.name_en       as product_name_en,
  p.name_km       as product_name_km,
  t.capacity_l,
  t.low_level_l,
  t.active,
  coalesce(m.volume_l, 0)::numeric(14,1) as volume_l
from public.tanks t
join public.facilities f on f.id = t.facility_id
left join public.products p on p.id = t.product_id
left join lateral (
  select sum(case when sm.to_tank_id = t.id then sm.qty else -sm.qty end) as volume_l
  from public.stock_movements sm
  where sm.to_tank_id = t.id or sm.from_tank_id = t.id
) m on true;

-- Stock per product per facility (bulk via tanks, packaged via untanked moves).
create view public.product_stock with (security_invoker = true) as
select x.product_id, x.facility_id, sum(x.delta)::numeric(14,1) as qty
from (
  select sm.product_id, t.facility_id, sm.qty as delta
    from public.stock_movements sm
    join public.tanks t on t.id = sm.to_tank_id
  union all
  select sm.product_id, t.facility_id, -sm.qty
    from public.stock_movements sm
    join public.tanks t on t.id = sm.from_tank_id
  union all
  select sm.product_id, sm.facility_id,
         case sm.type when 'IN' then sm.qty when 'OUT' then -sm.qty else 0 end
    from public.stock_movements sm
   where sm.from_tank_id is null and sm.to_tank_id is null
) x
group by x.product_id, x.facility_id;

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
  end as days_overdue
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

-- =====================================================================
-- Row Level Security
-- =====================================================================
alter table public.facilities         enable row level security;
alter table public.profiles           enable row level security;
alter table public.customers          enable row level security;
alter table public.products           enable row level security;
alter table public.product_costs      enable row level security;
alter table public.tanks              enable row level security;
alter table public.production_batches enable row level security;
alter table public.orders             enable row level security;
alter table public.order_items        enable row level security;
alter table public.payments           enable row level security;
alter table public.stock_movements    enable row level security;
alter table public.audit_log          enable row level security;

-- facilities / tanks: everyone on staff reads, owner + manager write
create policy facilities_select on public.facilities for select to authenticated
  using ((select public.is_role('owner','manager','staff_sales','staff_ops')));
create policy facilities_insert on public.facilities for insert to authenticated
  with check ((select public.is_role('owner','manager')));
create policy facilities_update on public.facilities for update to authenticated
  using ((select public.is_role('owner','manager')))
  with check ((select public.is_role('owner','manager')));

create policy tanks_select on public.tanks for select to authenticated
  using ((select public.is_role('owner','manager','staff_sales','staff_ops')));
create policy tanks_insert on public.tanks for insert to authenticated
  with check ((select public.is_role('owner','manager')));
create policy tanks_update on public.tanks for update to authenticated
  using ((select public.is_role('owner','manager')))
  with check ((select public.is_role('owner','manager')));

-- products: customers may read the catalogue too
create policy products_select on public.products for select to authenticated
  using ((select public.is_role('owner','manager','staff_sales','staff_ops','customer')));
create policy products_insert on public.products for insert to authenticated
  with check ((select public.is_role('owner','manager')));
create policy products_update on public.products for update to authenticated
  using ((select public.is_role('owner','manager')))
  with check ((select public.is_role('owner','manager')));

-- product_costs: OWNER ONLY
create policy product_costs_owner on public.product_costs for all to authenticated
  using ((select public.is_role('owner')))
  with check ((select public.is_role('owner')));

-- profiles: everyone reads their own row; owner + manager read all; owner edits
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_role('owner','manager')));
create policy profiles_update on public.profiles for update to authenticated
  using ((select public.is_role('owner')))
  with check ((select public.is_role('owner')));

-- customers: owner, manager, sales read/write; a customer reads their own row
create policy customers_select on public.customers for select to authenticated
  using (
    (select public.is_role('owner','manager','staff_sales'))
    or ((select public.is_role('customer')) and user_id = (select auth.uid()))
  );
create policy customers_insert on public.customers for insert to authenticated
  with check ((select public.is_role('owner','manager','staff_sales')));
create policy customers_update on public.customers for update to authenticated
  using ((select public.is_role('owner','manager','staff_sales')))
  with check ((select public.is_role('owner','manager','staff_sales')));

-- orders
create policy orders_select on public.orders for select to authenticated
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales','staff_ops')) and facility_id = (select public.current_facility_id()))
    or ((select public.is_role('customer')) and customer_id in (
          select c.id from public.customers c where c.user_id = (select auth.uid())))
  );
create policy orders_insert on public.orders for insert to authenticated
  with check (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id()))
  );
create policy orders_update on public.orders for update to authenticated
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id()))
  )
  with check (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id()))
  );

-- order_items: follow the parent order
create policy order_items_select on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));
create policy order_items_insert on public.order_items for insert to authenticated
  with check (exists (
    select 1 from public.orders o
     where o.id = order_id
       and ((select public.is_role('owner','manager'))
            or ((select public.is_role('staff_sales')) and o.facility_id = (select public.current_facility_id())))
  ));
create policy order_items_update on public.order_items for update to authenticated
  using (exists (
    select 1 from public.orders o
     where o.id = order_id
       and ((select public.is_role('owner','manager'))
            or ((select public.is_role('staff_sales')) and o.facility_id = (select public.current_facility_id())))
  ))
  with check (exists (
    select 1 from public.orders o
     where o.id = order_id
       and ((select public.is_role('owner','manager'))
            or ((select public.is_role('staff_sales')) and o.facility_id = (select public.current_facility_id())))
  ));
create policy order_items_delete on public.order_items for delete to authenticated
  using (exists (
    select 1 from public.orders o
     where o.id = order_id
       and ((select public.is_role('owner','manager'))
            or ((select public.is_role('staff_sales')) and o.facility_id = (select public.current_facility_id())))
  ));

-- payments (voiding goes through void_payment(); nobody updates directly)
create policy payments_select on public.payments for select to authenticated
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and exists (
          select 1 from public.orders o
           where o.id = order_id and o.facility_id = (select public.current_facility_id())))
    or ((select public.is_role('customer')) and exists (
          select 1 from public.orders o where o.id = order_id))
  );
create policy payments_insert on public.payments for insert to authenticated
  with check (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and exists (
          select 1 from public.orders o
           where o.id = order_id and o.facility_id = (select public.current_facility_id())))
  );

-- stock_movements: all staff read (tank levels must add up for everyone);
-- owner + manager write anywhere; ops write for their own facility
create policy stock_movements_select on public.stock_movements for select to authenticated
  using ((select public.is_role('owner','manager','staff_sales','staff_ops')));
create policy stock_movements_insert on public.stock_movements for insert to authenticated
  with check (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_ops')) and facility_id = (select public.current_facility_id()))
  );

-- production_batches
create policy production_batches_select on public.production_batches for select to authenticated
  using ((select public.is_role('owner','manager','staff_sales','staff_ops')));
create policy production_batches_insert on public.production_batches for insert to authenticated
  with check (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_ops')) and facility_id = (select public.current_facility_id()))
  );
create policy production_batches_update on public.production_batches for update to authenticated
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_ops')) and facility_id = (select public.current_facility_id()))
  )
  with check (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_ops')) and facility_id = (select public.current_facility_id()))
  );

-- audit_log: owner reads all; manager reads all except cost changes
create policy audit_log_select on public.audit_log for select to authenticated
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager')) and table_name <> 'product_costs')
  );

-- =====================================================================
-- Privileges. The Neon Data API runs each request as `authenticated`
-- (valid Neon Auth JWT) or `anonymous` (none). Start from nothing, also
-- for objects later migrations create (in case "Grant public schema
-- access" was ever ticked in the console), and grant exactly what the
-- policies above expect. Requires the Data API to be enabled first:
-- it creates both roles (NEXT-STEPS-NEON.md A4).
-- =====================================================================
revoke all on all tables    in schema public from anonymous, authenticated;
revoke all on all sequences in schema public from anonymous, authenticated;
revoke execute on all functions in schema public from public, anonymous, authenticated;
-- Defaults for objects this (owner) role creates later. Per-schema REVOKE
-- only undoes per-schema GRANTs, so revoke both ways; the global form is
-- also the only one that removes PUBLIC's built-in EXECUTE on functions.
alter default privileges in schema public revoke all on tables    from anonymous, authenticated;
alter default privileges in schema public revoke all on sequences from anonymous, authenticated;
alter default privileges in schema public revoke execute on functions from public, anonymous, authenticated;
alter default privileges revoke all on tables    from anonymous, authenticated;
alter default privileges revoke all on sequences from anonymous, authenticated;
alter default privileges revoke execute on functions from public, anonymous, authenticated;

grant usage on schema public to authenticated;

-- reads (rows are filtered by RLS; views inherit it via security_invoker)
grant select on all tables in schema public to authenticated;

-- catalogue + sites
grant insert, update on public.facilities to authenticated;
grant insert, update on public.products to authenticated;
grant insert, update on public.tanks to authenticated;
grant insert, update on public.product_costs to authenticated;
grant insert (name, phone, type, credit_limit, credit_currency, terms_days, notes, active),
      update (name, phone, type, credit_limit, credit_currency, terms_days, notes, active)
  on public.customers to authenticated;

-- people: only these columns, and only the owner passes the update policy
grant update (full_name, role, facility_id, active) on public.profiles to authenticated;

-- orders: status / code / created_by / confirmed_at are written by RPCs only
grant insert (customer_id, facility_id, currency, discount, due_date, notes),
      update (customer_id, facility_id, currency, discount, due_date, notes)
  on public.orders to authenticated;
-- unit_price is never client-supplied (trigger copies it from the product)
grant insert (order_id, product_id, tank_id, qty) on public.order_items to authenticated;
grant update (tank_id, qty) on public.order_items to authenticated;
grant delete on public.order_items to authenticated;

-- payments: insert only (voiding is an RPC); received_by is set by trigger
grant insert (order_id, amount, currency, method, reference, paid_at) on public.payments to authenticated;

-- stock ledger: insert only; order_id / batch_id are set by RPCs
grant insert (type, product_id, from_tank_id, to_tank_id, facility_id, qty, reason)
  on public.stock_movements to authenticated;

-- production: status / actual / completed_at are written by RPCs only
grant insert (facility_id, product_id, output_tank_id, target_qty, scheduled_for, supervisor_id),
      update (output_tank_id, target_qty, scheduled_for, supervisor_id)
  on public.production_batches to authenticated;

-- functions callable by signed-in users (helpers are needed by RLS policies)
grant execute on function public.current_user_role()                 to authenticated;
grant execute on function public.current_facility_id()               to authenticated;
grant execute on function public.is_role(public.user_role[])         to authenticated;
grant execute on function public.today_kh()                          to authenticated;
grant execute on function public.confirm_order(uuid)                 to authenticated;
grant execute on function public.create_order(uuid, uuid, public.currency_code, jsonb, numeric, text, boolean) to authenticated;
grant execute on function public.cancel_order(uuid, text)            to authenticated;
grant execute on function public.mark_order_delivered(uuid)          to authenticated;
grant execute on function public.void_payment(uuid, text)            to authenticated;
grant execute on function public.start_batch(uuid)                   to authenticated;
grant execute on function public.complete_batch(uuid, numeric)       to authenticated;
grant execute on function public.cancel_batch(uuid)                  to authenticated;

-- Scripts (migrate, seed) connect as the database owner, which bypasses
-- RLS; Neon has no service_role.

-- =====================================================================
-- Login accounts live in Neon Auth (neon_auth."user"); this schema never
-- writes there and puts no triggers on it. A login without a profile row
-- has no access: profiles are created by the owner's Users page through
-- admin_upsert_profile() (next migration) or by the seed script.
--
-- Link profiles and customer portal logins to Neon Auth users when that
-- table exists with uuid ids. No ON DELETE CASCADE: users are banned and
-- deactivated, never deleted. Elsewhere (a branch without Neon Auth, the
-- offline test database) the columns stay plain uuids.
-- =====================================================================
do $$
declare
  v_type text;
begin
  -- pg_catalog rather than information_schema, which hides columns the
  -- current role has no privileges on.
  select format_type(a.atttypid, a.atttypmod) into v_type
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'neon_auth' and c.relname = 'user' and a.attname = 'id' and not a.attisdropped;

  if v_type = 'uuid' then
    begin
      alter table public.profiles
        add constraint profiles_id_fkey foreign key (id) references neon_auth."user" (id);
      alter table public.customers
        add constraint customers_user_id_fkey foreign key (user_id) references neon_auth."user" (id);
    exception when insufficient_privilege then
      raise warning 'No REFERENCES privilege on neon_auth."user": profiles and customers are not linked by foreign key';
    end;
  else
    raise notice 'neon_auth."user".id is %: profiles and customers are not linked by foreign key',
      coalesce(v_type, 'missing');
  end if;
end $$;
