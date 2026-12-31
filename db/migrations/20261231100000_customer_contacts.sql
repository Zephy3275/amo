-- =====================================================================
-- Phase 8d, 1: the phone number comes first (the owner's requests of
-- 28 Dec 2026, PLAN2 Phase 8d).
--
-- 1. customers.phone2: some customers have two numbers.
-- 2. The name is optional. An empty one is filled with the phone number, so
--    every list, order and invoice still shows something, and it follows the
--    number until someone types a real name (name = phone means "no name").
--    Only a customer with neither a name nor a number is refused.
-- 3. customer_phone_owner() looks at both numbers.
-- 4. customers.photo: where the picture of the shop is kept, one per customer
--    and never required. The picture itself is in the file storage, not in
--    this database (its size limit, the nightly backup).
-- =====================================================================

alter table public.customers
  add column phone2 text check (length(phone2) <= 40),
  -- the customer's own folder, so nobody can point one customer at another one's picture
  add column photo text check (photo ~ ('^customers/' || id::text || '/[a-z0-9]{16,64}\.(jpg|png|webp)$'));

grant insert (phone2), update (phone2, photo) on public.customers to authenticated;

create or replace function public.customers_contact_rule()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.name   := nullif(trim(new.name), '');
  new.phone  := nullif(trim(new.phone), '');
  new.phone2 := nullif(trim(new.phone2), '');
  if new.phone is null then                          -- the only number is the first number
    new.phone := new.phone2;
    new.phone2 := null;
  end if;
  if tg_op = 'UPDATE' and new.name = old.name and old.name = old.phone then
    new.name := null;                                -- it only stood in for a name: it follows the new number
  end if;
  new.name := coalesce(new.name, new.phone);
  if new.name is null then
    raise exception 'Fill in a phone number or a name';
  end if;
  return new;
end $$;

create trigger customers_contact_rule
  before insert or update of name, phone, phone2 on public.customers
  for each row execute function public.customers_contact_rule();

-- As in 20261228180000, and it knows the second number too.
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
     and public.phone_key(p_phone) in (public.phone_key(c.phone), public.phone_key(c.phone2))
   order by c.created_at
   limit 1
$$;

revoke execute on function public.customers_contact_rule() from public, anonymous, authenticated;
