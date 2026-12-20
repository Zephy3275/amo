-- Discounts: owner and manager only (PLAN2 §9 Q2, decided by Zeph on 20 Dec 2026).
-- Until now every role that can create orders (sales too) could enter a
-- discount, up to the whole subtotal. The order screen now hides the box from
-- sales; this trigger makes the database refuse it on every write path too.
--
-- A separate trigger, so the existing order triggers stay as they are. It
-- checks signed-in users only: the owner connection (scripts, auth.uid() is
-- null) is not limited. Removing a discount (setting it to 0) stays allowed,
-- and so does editing other fields of a draft that already has one.

create or replace function public.orders_discount_rule()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and coalesce(new.discount, 0) > 0
     and (tg_op = 'INSERT' or new.discount is distinct from old.discount)
     and not public.is_role('owner', 'manager') then
    raise exception 'Only an owner or manager can give a discount' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger orders_discount_rule
  before insert or update of discount on public.orders
  for each row execute function public.orders_discount_rule();
