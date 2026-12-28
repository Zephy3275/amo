-- =====================================================================
-- Phase 8b, part B: whose customer is it (PLAN2 Phase 8b, the owner's requests
-- of 24 and 27 Dec 2026).
--
-- Every customer belongs to one person (the owner, a manager or a salesperson:
-- customers.salesperson_id), may be shared with others (customer_shares), or
-- is for everyone (the walk-in customer).
--
-- 1. customers: for_everyone, address, map_url (a Google Maps link).
-- 2. customer_shares: who else looks after a customer. Written only by
--    save_customer_shares().
-- 3. order_salespeople: whose sale an order was, saved the moment it is
--    confirmed, so sales pay (Phase 8c) stays right when a customer moves later.
-- 4. Sales staff see and use only their own and shared customers and the ones
--    for everyone, with those customers' orders and payments; of the walk-in
--    orders only the ones they made. Owner and managers see everything, ops
--    their facility's orders, as before.
-- 5. Only an owner or manager gives a customer to someone else, or takes someone
--    off a shared one. A salesperson shares their own customers with other sales staff.
-- 6. customer_phone_owner(): whose customer a phone number already is (the
--    name of that person only), because sales staff no longer see it themselves.
-- =====================================================================

-- ----- 1. customers -----------------------------------------------------------
alter table public.customers
  add column for_everyone boolean not null default false,
  add column address text check (address is null or length(address) <= 300),
  -- Google Maps links only: people tap them
  add column map_url text check (map_url is null or (length(map_url) <= 500 and map_url !~ '\s' and map_url ~*
    '^https://(maps\.app\.goo\.gl/|goo\.gl/maps/|maps\.google\.(com(\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})([/?]|$)|(www\.)?google\.(com(\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})/maps([/?]|$))'));

update public.customers set for_everyone = true, salesperson_id = null where name ~* 'walk-?in';

alter table public.customers
  add constraint customers_for_everyone_has_no_person check (not for_everyone or salesperson_id is null);
create index customers_salesperson_id_idx on public.customers (salesperson_id);

grant insert (for_everyone, address, map_url), update (for_everyone, address, map_url) on public.customers to authenticated;

-- ----- 2. who else looks after a customer ---------------------------------------
create table public.customer_shares (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers,
  salesperson_id uuid not null references public.profiles,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (customer_id, salesperson_id)
);
create index customer_shares_salesperson_idx on public.customer_shares (salesperson_id) where active;

create trigger customer_shares_set_updated_at
  before update on public.customer_shares
  for each row execute function public.set_updated_at();
create trigger customer_shares_no_delete
  before delete on public.customer_shares
  for each row execute function public.prevent_delete();
create trigger audit_customer_shares
  after insert or update or delete on public.customer_shares
  for each row execute function public.audit_trigger();

-- ----- 3. whose sale an order was ---------------------------------------------------
create table public.order_salespeople (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders,
  salesperson_id uuid not null references public.profiles,
  shared boolean not null,                  -- more than one person on this sale
  created_at timestamptz not null default now(),
  unique (order_id, salesperson_id)
);
create index order_salespeople_salesperson_idx on public.order_salespeople (salesperson_id);

create trigger order_salespeople_no_delete
  before delete on public.order_salespeople
  for each row execute function public.prevent_delete();
create trigger audit_order_salespeople
  after insert or update or delete on public.order_salespeople
  for each row execute function public.audit_trigger();

-- Internal: whose sale an order for this customer is, as the customer stands
-- now: its own person and everyone it is shared with (active people only).
-- With nobody left (walk-in, no salesperson) it is whoever made the order.
create or replace function public.sale_belongs_to(p_customer_id uuid, p_created_by uuid)
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  with people as (
    select c.salesperson_id as id
      from public.customers c
     where c.id = p_customer_id and not c.for_everyone
    union
    select s.salesperson_id
      from public.customer_shares s
      join public.customers c on c.id = s.customer_id
     where s.customer_id = p_customer_id and s.active and not c.for_everyone
  ), selling as (
    select p.id
      from people
      join public.profiles p on p.id = people.id
     where p.active and p.role in ('owner', 'manager', 'staff_sales')
  )
  select s.id from selling s
  union all
  select p_created_by where not exists (select 1 from selling)
$$;

-- A trigger rather than a line in confirm_order(), so every way of confirming
-- an order (the seed scripts too) writes it down.
create or replace function public.orders_note_salespeople()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.order_salespeople (order_id, salesperson_id, shared)
  select new.id, who.id, count(*) over () > 1
    from public.sale_belongs_to(new.customer_id, new.created_by) as who(id)
  on conflict (order_id, salesperson_id) do nothing;
  return null;
end $$;

create trigger orders_note_salespeople
  after update of status on public.orders
  for each row when (old.status = 'draft' and new.status = 'confirmed')
  execute function public.orders_note_salespeople();

-- the orders confirmed until now
insert into public.order_salespeople (order_id, salesperson_id, shared)
select o.id, who.id, count(*) over (partition by o.id) > 1
  from public.orders o
 cross join lateral public.sale_belongs_to(o.customer_id, o.created_by) as who(id)
 where o.status in ('confirmed', 'delivered');

-- ----- 4. who sees what -----------------------------------------------------------------
-- The customers the signed-in salesperson looks after: their own, and the ones
-- shared with them. Policies read it once per query: "id in (select ...)".
create or replace function public.my_customer_ids()
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  select c.id from public.customers c where c.salesperson_id = auth.uid()
  union
  select s.customer_id
    from public.customer_shares s
    join public.customers c on c.id = s.customer_id
   where s.salesperson_id = auth.uid() and s.active and not c.for_everyone
$$;

-- Internal: may the signed-in salesperson work with this order? The same rule
-- as in the policies on orders below, for the functions that skip them.
create or replace function public.sales_may_use_order(p_customer_id uuid, p_created_by uuid, p_facility_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    p_facility_id = public.current_facility_id()
    and (p_customer_id in (select public.my_customer_ids())
         or (p_created_by = auth.uid()
             and exists (select 1 from public.customers c where c.id = p_customer_id and c.for_everyone))),
    false)
$$;

-- salesperson_id is written out: a customer being added is not in
-- my_customer_ids() yet, and "insert ... returning" must pass this policy too.
alter policy customers_select on public.customers
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales'))
        and (salesperson_id = (select auth.uid())
             or for_everyone
             or id in (select public.my_customer_ids())))
    or ((select public.is_role('customer')) and user_id = (select auth.uid()))
  );
alter policy customers_update on public.customers
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales'))
        and (salesperson_id = (select auth.uid()) or id in (select public.my_customer_ids())))
  )
  with check (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales'))
        and (salesperson_id = (select auth.uid()) or id in (select public.my_customer_ids())))
  );

-- order_items, payments and the order views follow by themselves: they read
-- orders with the caller's rights.
alter policy orders_select on public.orders
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_ops')) and facility_id = (select public.current_facility_id()))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id())
        and (customer_id in (select public.my_customer_ids())
             or (created_by = (select auth.uid())
                 and customer_id in (select c.id from public.customers c where c.for_everyone))))
    or ((select public.is_role('customer')) and customer_id in (
          select c.id from public.customers c where c.user_id = (select auth.uid())))
  );
alter policy orders_insert on public.orders
  with check (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id())
        and (customer_id in (select public.my_customer_ids())
             or (created_by = (select auth.uid())
                 and customer_id in (select c.id from public.customers c where c.for_everyone))))
  );
alter policy orders_update on public.orders
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id())
        and (customer_id in (select public.my_customer_ids())
             or (created_by = (select auth.uid())
                 and customer_id in (select c.id from public.customers c where c.for_everyone))))
  )
  with check (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id())
        and (customer_id in (select public.my_customer_ids())
             or (created_by = (select auth.uid())
                 and customer_id in (select c.id from public.customers c where c.for_everyone))))
  );

alter table public.customer_shares enable row level security;
create policy customer_shares_select on public.customer_shares for select to authenticated
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and customer_id in (select public.my_customer_ids()))
  );
alter table public.order_salespeople enable row level security;
create policy order_salespeople_select on public.order_salespeople for select to authenticated
  using (
    (select public.is_role('owner','manager'))
    or ((select public.is_role('staff_sales')) and salesperson_id = (select auth.uid()))
  );
grant select on public.customer_shares, public.order_salespeople to authenticated;

-- The three functions that change an order skip the policies, so they ask the
-- same question. Otherwise as in 20261223150000 (confirm) and the first
-- migration (cancel, deliver).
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
          or (public.is_role('staff_sales') and public.sales_may_use_order(v_order.customer_id, v_order.created_by, v_order.facility_id))) then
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
            or (public.is_role('staff_sales') and public.sales_may_use_order(v_order.customer_id, v_order.created_by, v_order.facility_id))) then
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
          or (public.is_role('staff_sales') and public.sales_may_use_order(v_order.customer_id, v_order.created_by, v_order.facility_id))) then
    raise exception 'You are not allowed to update this order' using errcode = '42501';
  end if;
  if v_order.status <> 'confirmed' then
    raise exception 'Only confirmed orders can be marked as delivered';
  end if;
  update public.orders set status = 'delivered' where id = p_order_id;
end $$;

-- ----- 5. who may change whose customer it is -----------------------------------------------
-- As in 20261223150000, and: a salesperson can no longer take over a customer
-- (they could set themselves), nor make one for everyone.
create or replace function public.customers_salesperson_rule()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.for_everyone then
    new.salesperson_id := null;                          -- for everyone: nobody's own
  end if;
  if auth.uid() is not null and public.is_role('staff_sales') then
    if new.for_everyone and (tg_op = 'INSERT' or not old.for_everyone) then
      raise exception 'Only an owner or manager can open a customer to everyone' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' then
      new.salesperson_id := coalesce(new.salesperson_id, auth.uid());   -- a salesperson's new customer is theirs
      if new.salesperson_id <> auth.uid() then
        raise exception 'Only an owner or manager can give a customer to another salesperson' using errcode = '42501';
      end if;
    elsif new.salesperson_id is distinct from old.salesperson_id then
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

drop trigger customers_salesperson_rule on public.customers;
create trigger customers_salesperson_rule
  before insert or update of salesperson_id, for_everyone on public.customers
  for each row execute function public.customers_salesperson_rule();

-- Who else looks after a customer: the whole list at once. The owner and
-- managers set anyone; a salesperson adds other sales staff to their own customers.
create or replace function public.save_customer_shares(p_customer_id uuid, p_salesperson_ids uuid[])
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_customer public.customers%rowtype;
  v_boss     boolean := public.is_role('owner', 'manager');
  v_wanted   uuid[];
begin
  select * into v_customer from public.customers where id = p_customer_id for update;
  if not v_boss and not (public.is_role('staff_sales') and v_customer.salesperson_id is not distinct from auth.uid()) then
    raise exception 'You can only share your own customers' using errcode = '42501';
  end if;
  if v_customer.id is null then
    raise exception 'Customer not found';
  end if;

  v_wanted := array(select distinct w from unnest(coalesce(p_salesperson_ids, '{}')) as w
                     where w is not null and w is distinct from v_customer.salesperson_id);
  if v_customer.for_everyone and cardinality(v_wanted) > 0 then
    raise exception 'This customer is already for everyone';
  end if;
  if exists (select 1 from unnest(v_wanted) as w
              where not exists (select 1 from public.customer_shares s
                                 where s.customer_id = p_customer_id and s.salesperson_id = w and s.active)
                and not exists (select 1 from public.profiles p
                                 where p.id = w and p.active
                                   and (p.role = 'staff_sales' or (v_boss and p.role in ('owner', 'manager'))))) then
    raise exception 'Choose an active salesperson';
  end if;
  if not v_boss and exists (select 1 from public.customer_shares s
                             where s.customer_id = p_customer_id and s.active and s.salesperson_id <> all (v_wanted)) then
    raise exception 'Only an owner or manager can take someone off a shared customer' using errcode = '42501';
  end if;

  update public.customer_shares s set active = false
   where s.customer_id = p_customer_id and s.active and s.salesperson_id <> all (v_wanted);
  insert into public.customer_shares (customer_id, salesperson_id)
  select p_customer_id, w from unnest(v_wanted) as w
  on conflict (customer_id, salesperson_id) do update set active = true
   where not customer_shares.active;
end $$;

-- ----- 6. names and phone numbers for sales staff ------------------------------------------------
-- Who can look after customers. Sales staff can't read other people's profiles.
create or replace function public.salespeople_names()
returns table (id uuid, full_name text, role public.user_role)
language sql stable security definer
set search_path = public
as $$
  select p.id, p.full_name, p.role
    from public.profiles p
   where p.active and p.role in ('owner', 'manager', 'staff_sales')
     and public.is_role('owner', 'manager', 'staff_sales')
   order by p.full_name
$$;

-- Internal: a phone number to compare by: digits only, without the country code
-- or leading zeros ("+855 12 345 678" = "012 345 678").
create or replace function public.phone_key(p_phone text)
returns text
language sql immutable
set search_path = public
as $$
  select ltrim(regexp_replace(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '^(00)?855', ''), '0')
$$;

-- Is this phone number already a customer's? No row: no. One row: yes, with the
-- name of whoever looks after that customer (null: nobody in particular).
-- Nothing else about the customer.
create or replace function public.customer_phone_owner(p_phone text)
returns table (salesperson text)
language sql stable security definer
set search_path = public
as $$
  select p.full_name
    from public.customers c
    left join public.profiles p on p.id = c.salesperson_id
   where public.is_role('owner', 'manager', 'staff_sales')
     and length(public.phone_key(p_phone)) >= 6
     and public.phone_key(c.phone) = public.phone_key(p_phone)
   order by c.created_at
   limit 1
$$;

-- ----- privileges ------------------------------------------------------------------------------------
revoke execute on function public.sale_belongs_to(uuid, uuid) from public, anonymous, authenticated;
revoke execute on function public.orders_note_salespeople() from public, anonymous, authenticated;
revoke execute on function public.sales_may_use_order(uuid, uuid, uuid) from public, anonymous, authenticated;
revoke execute on function public.phone_key(text) from public, anonymous, authenticated;
revoke execute on function public.my_customer_ids() from public, anonymous;
revoke execute on function public.save_customer_shares(uuid, uuid[]) from public, anonymous;
revoke execute on function public.salespeople_names() from public, anonymous;
revoke execute on function public.customer_phone_owner(text) from public, anonymous;
grant execute on function public.my_customer_ids() to authenticated;              -- used in the policies above
grant execute on function public.save_customer_shares(uuid, uuid[]) to authenticated;
grant execute on function public.salespeople_names() to authenticated;
grant execute on function public.customer_phone_owner(text) to authenticated;
