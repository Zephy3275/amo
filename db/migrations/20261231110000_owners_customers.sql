-- =====================================================================
-- Phase 8d, 2: the owner's own customers are hers alone (her request of
-- 28 Dec 2026; Zeph, 31 Dec 2026: managers don't see them either, and it
-- can be changed later).
--
-- Since 20261228180000 sales staff see only their own and shared customers;
-- managers still saw everyone's. Now:
--
-- 1. app_settings.managers_see_owner_customers, off. The owner switches it on
--    her Customers page.
-- 2. While it is off, a manager sees a customer the owner looks after only when
--    she shares it with them. The same goes for that customer's orders with
--    their lines and payments, whose sale it was, and who shares it.
--    "Orders of the customers you can see": the policy on orders asks the
--    policy on customers, so the rule stands in one place.
-- 3. Only the owner decides about her own customers: a manager can't give her
--    one, take one from her, or change who shares it.
-- 4. The functions that skip the policies (confirm, cancel, deliver, void a
--    payment) are stopped by a trigger on the row they change.
-- 5. audit_log holds whole rows of all of this, so while the setting is off a
--    manager can't read the history of customers, orders and payments.
-- =====================================================================

-- ----- 1. the setting ---------------------------------------------------------
alter table public.app_settings
  add column managers_see_owner_customers boolean not null default false;
grant update (managers_see_owner_customers) on public.app_settings to authenticated;

create or replace function public.managers_see_owner_customers()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select s.managers_see_owner_customers from public.app_settings s limit 1), false)
$$;

-- The owners, for the rules about managers (nobody else gets an answer).
create or replace function public.owner_ids()
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  select p.id from public.profiles p where p.role = 'owner' and public.is_role('manager')
$$;

-- Internal, for functions and triggers that skip the policies: is this one of
-- the owner's own customers, which the signed-in manager may not touch? The
-- same rule as in customers_select. False for anyone who isn't a manager.
create or replace function public.kept_from_manager(p_customer_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.is_role('manager')
     and not public.managers_see_owner_customers()
     and exists (select 1 from public.customers c
                  where c.id = p_customer_id
                    and c.salesperson_id in (select public.owner_ids())
                    and c.id not in (select public.my_customer_ids()))
$$;

-- ----- 2. who sees what -------------------------------------------------------------
-- The parts for sales staff, ops and customers are as in 20261228180000.
alter policy customers_select on public.customers
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager'))
        and ((select public.managers_see_owner_customers())
             or salesperson_id is null
             or salesperson_id not in (select public.owner_ids())
             or id in (select public.my_customer_ids())))
    or ((select public.is_role('staff_sales'))
        and (salesperson_id = (select public.current_user_id())
             or for_everyone
             or id in (select public.my_customer_ids())))
    or ((select public.is_role('customer')) and user_id = (select public.current_user_id()))
  );
alter policy customers_update on public.customers
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager'))
        and ((select public.managers_see_owner_customers())
             or salesperson_id is null
             or salesperson_id not in (select public.owner_ids())
             or id in (select public.my_customer_ids())))
    or ((select public.is_role('staff_sales'))
        and (salesperson_id = (select public.current_user_id()) or id in (select public.my_customer_ids())))
  )
  with check (
    (select public.is_role('owner', 'manager'))          -- what a manager may change: the trigger in 3
    or ((select public.is_role('staff_sales'))
        and (salesperson_id = (select public.current_user_id()) or id in (select public.my_customer_ids())))
  );

alter policy orders_select on public.orders
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager')) and customer_id in (select c.id from public.customers c))
    or ((select public.is_role('staff_ops')) and facility_id = (select public.current_facility_id()))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id())
        and (customer_id in (select public.my_customer_ids())
             or (created_by = (select public.current_user_id())
                 and customer_id in (select c.id from public.customers c where c.for_everyone))))
    or ((select public.is_role('customer')) and customer_id in (
          select c.id from public.customers c where c.user_id = (select public.current_user_id())))
  );
alter policy orders_insert on public.orders
  with check (
    (select public.is_role('owner'))
    or ((select public.is_role('manager')) and customer_id in (select c.id from public.customers c))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id())
        and (customer_id in (select public.my_customer_ids())
             or (created_by = (select public.current_user_id())
                 and customer_id in (select c.id from public.customers c where c.for_everyone))))
  );
alter policy orders_update on public.orders
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager')) and customer_id in (select c.id from public.customers c))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id())
        and (customer_id in (select public.my_customer_ids())
             or (created_by = (select public.current_user_id())
                 and customer_id in (select c.id from public.customers c where c.for_everyone))))
  )
  with check (
    (select public.is_role('owner'))
    or ((select public.is_role('manager')) and customer_id in (select c.id from public.customers c))
    or ((select public.is_role('staff_sales')) and facility_id = (select public.current_facility_id())
        and (customer_id in (select public.my_customer_ids())
             or (created_by = (select public.current_user_id())
                 and customer_id in (select c.id from public.customers c where c.for_everyone))))
  );
-- order_items and the order views follow by themselves: they read orders with the caller's rights.

alter policy payments_select on public.payments
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager')) and order_id in (select o.id from public.orders o))
    or ((select public.is_role('staff_sales')) and exists (
          select 1 from public.orders o
           where o.id = order_id and o.facility_id = (select public.current_facility_id())))
    or ((select public.is_role('customer')) and exists (
          select 1 from public.orders o where o.id = order_id))
  );
alter policy payments_insert on public.payments
  with check (
    (select public.is_role('owner'))
    or ((select public.is_role('manager')) and order_id in (select o.id from public.orders o))
    or ((select public.is_role('staff_sales')) and exists (
          select 1 from public.orders o
           where o.id = order_id and o.facility_id = (select public.current_facility_id())))
  );

alter policy customer_shares_select on public.customer_shares
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager')) and customer_id in (select c.id from public.customers c))
    or ((select public.is_role('staff_sales')) and customer_id in (select public.my_customer_ids()))
  );
alter policy order_salespeople_select on public.order_salespeople
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager')) and order_id in (select o.id from public.orders o))
    or ((select public.is_role('staff_sales')) and salesperson_id = (select public.current_user_id()))
  );

-- ----- 5. the history -----------------------------------------------------------------
alter policy audit_log_select on public.audit_log
  using (
    (select public.is_role('owner'))
    or ((select public.is_role('manager'))
        and table_name not in ('product_costs', 'pay_rates', 'pay_settings', 'pay_statements')
        and ((select public.managers_see_owner_customers())
             or table_name not in ('customers', 'customer_shares', 'orders', 'order_items', 'order_salespeople', 'payments')))
  );

-- ----- 3. only the owner decides about her own customers ---------------------------------
-- As in 20261228180000, plus the rule for managers.
create or replace function public.customers_salesperson_rule()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.for_everyone then
    new.salesperson_id := null;                          -- for everyone: nobody's own
  end if;
  if public.current_user_id() is not null and public.is_role('staff_sales') then
    if new.for_everyone and (tg_op = 'INSERT' or not old.for_everyone) then
      raise exception 'Only an owner or manager can open a customer to everyone' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' then
      new.salesperson_id := coalesce(new.salesperson_id, public.current_user_id());   -- a salesperson's new customer is theirs
      if new.salesperson_id <> public.current_user_id() then
        raise exception 'Only an owner or manager can give a customer to another salesperson' using errcode = '42501';
      end if;
    elsif new.salesperson_id is distinct from old.salesperson_id then
      raise exception 'Only an owner or manager can give a customer to another salesperson' using errcode = '42501';
    end if;
  end if;
  if public.is_role('manager') and not public.managers_see_owner_customers()
     and (tg_op = 'INSERT' or new.salesperson_id is distinct from old.salesperson_id)
     and exists (select 1 from public.owner_ids() as o(id)
                  where o.id in (new.salesperson_id, case when tg_op = 'UPDATE' then old.salesperson_id end)) then
    raise exception 'Only the owner can decide about her own customers' using errcode = '42501';
  end if;
  if new.salesperson_id is not null
     and (tg_op = 'INSERT' or new.salesperson_id is distinct from old.salesperson_id)
     and not exists (select 1 from public.profiles p
                      where p.id = new.salesperson_id and p.active and p.role in ('owner', 'manager', 'staff_sales')) then
    raise exception 'Choose an active salesperson';
  end if;
  return new;
end $$;

-- As in 20261228180000, plus the rule for managers. The form always sends the
-- whole list, so an unchanged one is fine.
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
  if not v_boss and not (public.is_role('staff_sales') and v_customer.salesperson_id is not distinct from public.current_user_id()) then
    raise exception 'You can only share your own customers' using errcode = '42501';
  end if;
  if v_customer.id is null then
    raise exception 'Customer not found';
  end if;

  v_wanted := array(select distinct w from unnest(coalesce(p_salesperson_ids, '{}')) as w
                     where w is not null and w is distinct from v_customer.salesperson_id);
  if public.is_role('manager') and not public.managers_see_owner_customers()
     and v_customer.salesperson_id in (select public.owner_ids())
     and exists (select s.salesperson_id from public.customer_shares s where s.customer_id = p_customer_id and s.active and s.salesperson_id <> all (v_wanted)
                 union all
                 select w from unnest(v_wanted) as w
                  where not exists (select 1 from public.customer_shares s where s.customer_id = p_customer_id and s.active and s.salesperson_id = w)) then
    raise exception 'Only the owner can decide about her own customers' using errcode = '42501';
  end if;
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

-- ----- 4. functions that skip the policies --------------------------------------------------
-- confirm_order(), cancel_order() and mark_order_delivered() change the order,
-- void_payment() the payment. A trigger also covers whatever is added later.
create or replace function public.orders_manager_rule()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if public.kept_from_manager(old.customer_id) then
    raise exception 'You are not allowed to change this order' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger orders_manager_rule
  before update on public.orders
  for each row execute function public.orders_manager_rule();

create or replace function public.payments_manager_rule()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if public.kept_from_manager((select o.customer_id from public.orders o where o.id = new.order_id)) then
    raise exception 'You are not allowed to change this payment' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger payments_manager_rule
  before insert or update on public.payments
  for each row execute function public.payments_manager_rule();

-- ----- privileges ------------------------------------------------------------------------------
revoke execute on function public.kept_from_manager(uuid) from public, anonymous, authenticated;
revoke execute on function public.orders_manager_rule() from public, anonymous, authenticated;
revoke execute on function public.payments_manager_rule() from public, anonymous, authenticated;
revoke execute on function public.managers_see_owner_customers() from public, anonymous;
revoke execute on function public.owner_ids() from public, anonymous;
grant execute on function public.managers_see_owner_customers() to authenticated;   -- used in the policies above
grant execute on function public.owner_ids() to authenticated;
