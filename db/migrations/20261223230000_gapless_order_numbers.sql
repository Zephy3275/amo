-- =====================================================================
-- Phase 8: order numbers without gaps (Zeph, 23 Dec 2026, before go-live).
--
-- The order number is also the invoice number (ORD-2026-00117). Until now
-- it came from a sequence, and a sequence hands out numbers outside the
-- transaction: when saving an order failed after its number was taken (for
-- example "Product is not available" for a product archived a moment
-- before), that number was lost and the list skipped one (00038, 00040).
--
-- Now the number comes from a counter row that changes inside the same
-- transaction as the order. If the order fails, the counter goes back with
-- it, so only orders that were really saved get a number, one after
-- another. Drafts get their number when saved; cancelled orders keep theirs
-- (orders are never deleted). Two people saving at the same moment wait a
-- few milliseconds for each other (the counter row stays locked until the
-- first order is saved or fails).
--
-- Unchanged: the format, and the counter keeps running across years
-- (ORD-2027-00118 follows ORD-2026-00117), as the sequence did. Fixed on
-- the way: lpad() cut numbers above 99999 to five digits (a duplicate code
-- at order 100,000); they now just grow to six digits.
-- =====================================================================

-- Internal counters, one row per kind of document. Clients get nothing:
-- RLS on with no policies, no grants (the migrations' defaults revoke
-- them too). Only orders_before_insert() (security definer) changes it.
create table public.doc_counters (
  name       text primary key,
  last_value bigint not null check (last_value >= 0),
  updated_at timestamptz not null default now()
);
alter table public.doc_counters enable row level security;
revoke all on public.doc_counters from public, anonymous, authenticated;

-- Start after the highest number already on an order: development keeps its
-- orders from the old sequence; a new database starts at 0, so its first
-- order is ORD-YYYY-00001.
insert into public.doc_counters (name, last_value)
select 'order', coalesce(max((substring(code from '(\d+)$'))::bigint), 0)
  from public.orders;

comment on sequence public.order_code_seq is
  'Unused since 23 Dec 2026: order numbers come from doc_counters (no gaps).';

-- Same as 20261223090000_stock_switch.sql, except where the number comes from.
create or replace function public.orders_before_insert()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_no bigint;
begin
  if new.code is null or new.code = '' then
    -- locks the counter row until this order is saved or fails; a failure
    -- rolls the counter back too, so no number is ever skipped
    update public.doc_counters
       set last_value = last_value + 1, updated_at = now()
     where name = 'order'
    returning last_value into v_no;
    if v_no is null then
      raise exception 'The order counter is missing (doc_counters)';
    end if;
    new.code := 'ORD-' || to_char(public.today_kh(), 'YYYY') || '-'
                || lpad(v_no::text, greatest(5, length(v_no::text)), '0');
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

revoke execute on function public.orders_before_insert() from public, anonymous, authenticated;
