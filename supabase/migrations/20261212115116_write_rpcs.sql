-- =====================================================================
-- Write RPCs for the three ledger tables whose required columns are filled
-- by triggers (created_by, received_by, batch code). Going through these
-- SECURITY INVOKER functions keeps the app independent of those columns,
-- so regenerated types never force it to send them. The caller's RLS,
-- column grants and every integrity trigger still apply.
-- =====================================================================

-- Record a stock movement. facility_id is derived from the tank(s) for bulk
-- products and is only needed for packaged (untanked) stock.
create or replace function public.record_movement(
  p_type public.movement_type,
  p_product_id uuid,
  p_qty numeric,
  p_from_tank_id uuid default null,
  p_to_tank_id uuid default null,
  p_facility_id uuid default null,
  p_reason text default null
)
returns uuid
language plpgsql security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.stock_movements (type, product_id, from_tank_id, to_tank_id, facility_id, qty, reason)
  values (p_type, p_product_id, p_from_tank_id, p_to_tank_id, p_facility_id, p_qty, nullif(trim(p_reason), ''))
  returning id into v_id;
  return v_id;
end $$;

-- Record a payment against a confirmed order. The currency is always the
-- order's currency; amount <= balance is enforced by the payments trigger.
create or replace function public.record_payment(
  p_order_id uuid,
  p_amount numeric,
  p_method public.payment_method,
  p_reference text default null,
  p_paid_at timestamptz default null
)
returns uuid
language plpgsql security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.payments (order_id, amount, currency, method, reference, paid_at)
  values (
    p_order_id,
    p_amount,
    (select o.currency from public.orders o where o.id = p_order_id),
    p_method,
    nullif(trim(p_reference), ''),
    coalesce(p_paid_at, now())
  )
  returning id into v_id;
  return v_id;
end $$;

-- Schedule a production batch (code B-YYYY-NNN is assigned by trigger).
create or replace function public.create_batch(
  p_facility_id uuid,
  p_product_id uuid,
  p_target_qty numeric,
  p_output_tank_id uuid default null,
  p_scheduled_for date default null,
  p_supervisor_id uuid default null
)
returns uuid
language plpgsql security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.production_batches (facility_id, product_id, output_tank_id, target_qty, scheduled_for, supervisor_id)
  values (p_facility_id, p_product_id, p_output_tank_id, p_target_qty, p_scheduled_for, p_supervisor_id)
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.record_movement(public.movement_type, uuid, numeric, uuid, uuid, uuid, text) from public, anon;
revoke execute on function public.record_payment(uuid, numeric, public.payment_method, text, timestamptz) from public, anon;
revoke execute on function public.create_batch(uuid, uuid, numeric, uuid, date, uuid) from public, anon;

grant execute on function public.record_movement(public.movement_type, uuid, numeric, uuid, uuid, uuid, text) to authenticated, service_role;
grant execute on function public.record_payment(uuid, numeric, public.payment_method, text, timestamptz) to authenticated, service_role;
grant execute on function public.create_batch(uuid, uuid, numeric, uuid, date, uuid) to authenticated, service_role;
