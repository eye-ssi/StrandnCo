-- Prompt 3: FIFO deduction, cancel restore to original lot, adjust_stock, walk-in/online sale RPCs, and RLS lock
-- Additive and idempotent migration

-- 1. Batch deductions table (order/sale item to lot)
create table if not exists public.batch_deductions (
  id text primary key default ('ded-' || substr(gen_random_uuid()::text, 1, 8)),
  order_id text not null,
  order_item_id text not null default '',
  product_id text not null references public.products(id) on delete cascade,
  variant_id text not null,
  batch_id text not null references public.inventory_batches(id) on delete restrict,
  qty integer not null check (qty > 0),
  unit_cost numeric(12, 2) not null default 0,
  restored_at timestamptz,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_batch_deductions_order_id on public.batch_deductions (order_id);
create index if not exists idx_batch_deductions_batch_id on public.batch_deductions (batch_id);

alter table public.batch_deductions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'batch_deductions' and policyname = 'Allow public read batch_deductions'
  ) then
    create policy "Allow public read batch_deductions"
      on public.batch_deductions for select
      using (true);
  end if;
end $$;

-- 2. Helper: sync products.variants[].stock, products.stock, and inventory.current_stock from inventory_batches
create or replace function private.sync_product_variant_stock(p_product_id text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_prod record;
  v_new_variants jsonb;
  v_new_total integer := 0;
begin
  select * into v_prod from public.products where id = p_product_id for update;
  if not found then return; end if;

  if jsonb_typeof(v_prod.variants) = 'array' and jsonb_array_length(v_prod.variants) > 0 then
    select jsonb_agg(
      jsonb_set(
        elem,
        '{stock}',
        to_jsonb(
          coalesce((
            select sum(b.remaining_qty)::integer
            from public.inventory_batches b
            where b.product_id = p_product_id
              and b.variant_id = (elem->>'id')
          ), 0)
        )
      )
    ) into v_new_variants
    from jsonb_array_elements(v_prod.variants) elem;

    select coalesce(sum((elem->>'stock')::integer), 0)
    into v_new_total
    from jsonb_array_elements(v_new_variants) elem;
  else
    v_new_variants := v_prod.variants;
    select coalesce(sum(b.remaining_qty), 0)::integer
    into v_new_total
    from public.inventory_batches b
    where b.product_id = p_product_id;
  end if;

  update public.products
  set variants = coalesce(v_new_variants, variants),
      stock = v_new_total
  where id = p_product_id;

  update public.inventory
  set current_stock = v_new_total
  where product_id = p_product_id;
end $$;

-- 3. Core FIFO deduction helper (locks lots, deducts oldest first, records batch_deductions & stock_movements)
create or replace function private.deduct_stock_fifo(
  p_product_id text,
  p_variant_id text,
  p_qty integer,
  p_reference text,
  p_order_item_id text,
  p_movement_type text,
  p_reason text,
  p_actor_email text,
  p_is_test boolean default false
)
returns numeric
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_lot record;
  v_available integer := 0;
  v_remaining integer;
  v_take integer;
  v_total_cost numeric := 0;
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'Quantity must be greater than 0.';
  end if;

  -- Lock all lots for this variant in FIFO order
  for v_lot in
    select *
    from public.inventory_batches
    where product_id = p_product_id
      and variant_id = p_variant_id
      and remaining_qty > 0
    order by date_received asc, created_at asc, id asc
    for update
  loop
    v_available := v_available + v_lot.remaining_qty;
  end loop;

  if v_available < p_qty then
    raise exception 'Not enough stock available for this item.';
  end if;

  v_remaining := p_qty;

  for v_lot in
    select *
    from public.inventory_batches
    where product_id = p_product_id
      and variant_id = p_variant_id
      and remaining_qty > 0
    order by date_received asc, created_at asc, id asc
    for update
  loop
    exit when v_remaining <= 0;
    v_take := least(v_lot.remaining_qty, v_remaining);

    update public.inventory_batches
    set remaining_qty = remaining_qty - v_take
    where id = v_lot.id;

    insert into public.batch_deductions (
      order_id, order_item_id, product_id, variant_id, batch_id, qty, unit_cost, is_test
    ) values (
      p_reference, coalesce(p_order_item_id, ''), p_product_id, p_variant_id, v_lot.id,
      v_take, coalesce(v_lot.unit_cost, 0), coalesce(p_is_test, false)
    );

    insert into public.stock_movements (
      product_id, variant_id, sku, batch_id, reference, qty, movement_type, reason, actor_email, is_test
    ) values (
      p_product_id, p_variant_id, v_lot.sku, v_lot.id, p_reference,
      -v_take, p_movement_type, coalesce(p_reason, ''), coalesce(p_actor_email, ''), coalesce(p_is_test, false)
    );

    v_total_cost := v_total_cost + (v_take * coalesce(v_lot.unit_cost, 0));
    v_remaining := v_remaining - v_take;
  end loop;

  perform private.sync_product_variant_stock(p_product_id);

  return v_total_cost;
end $$;

-- 4. Core restore helper (returns each quantity to its ORIGINAL lot, exactly once)
create or replace function private.restore_order_lots(
  p_order_id text,
  p_actor_email text default ''
)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_total_rows integer := 0;
  v_unrestored_rows integer := 0;
  v_ded record;
  v_sku text;
  v_restored_qty integer := 0;
begin
  select count(*), count(*) filter (where restored_at is null)
  into v_total_rows, v_unrestored_rows
  from public.batch_deductions
  where order_id = p_order_id;

  if v_total_rows = 0 then
    return 0;
  end if;

  if v_unrestored_rows = 0 then
    raise exception 'This order has already been cancelled and restored.';
  end if;

  for v_ded in
    select d.*, b.sku as batch_sku
    from public.batch_deductions d
    join public.inventory_batches b on b.id = d.batch_id
    where d.order_id = p_order_id
      and d.restored_at is null
    for update of d
  loop
    update public.inventory_batches
    set remaining_qty = remaining_qty + v_ded.qty
    where id = v_ded.batch_id;

    update public.batch_deductions
    set restored_at = now()
    where id = v_ded.id;

    insert into public.stock_movements (
      product_id, variant_id, sku, batch_id, reference, qty, movement_type, reason, actor_email, is_test
    ) values (
      v_ded.product_id, v_ded.variant_id, coalesce(v_ded.batch_sku, ''), v_ded.batch_id, p_order_id,
      v_ded.qty, 'cancel_return', 'Order cancelled', coalesce(p_actor_email, ''), v_ded.is_test
    );

    perform private.sync_product_variant_stock(v_ded.product_id);
    v_restored_qty := v_restored_qty + v_ded.qty;
  end loop;

  return v_restored_qty;
end $$;

-- 5. RPC: adjust_stock (positive makes a lot with cost; negative deducts FIFO; reason required)
create or replace function public.adjust_stock(
  p_token text,
  p_product_id text,
  p_variant_id text,
  p_qty_delta integer,
  p_reason text,
  p_unit_cost numeric default null,
  p_is_test boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text;
  v_reason text;
  v_prod record;
  v_var jsonb;
  v_sku text;
  v_cost numeric(12, 2);
  v_lot_id text;
  v_ref text;
begin
  v_email := private.portal_email(p_token);
  v_reason := trim(coalesce(p_reason, ''));
  if v_reason = '' then
    raise exception 'A reason is required for stock adjustments.';
  end if;

  if p_qty_delta is null or p_qty_delta = 0 then
    raise exception 'Adjustment quantity cannot be zero.';
  end if;

  select * into v_prod from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Product not found.';
  end if;

  select elem into v_var
  from jsonb_array_elements(coalesce(v_prod.variants, '[]'::jsonb)) elem
  where elem->>'id' = p_variant_id
  limit 1;
  v_sku := coalesce(nullif(v_var->>'sku', ''), v_prod.sku, '');
  v_ref := 'ADJ-' || to_char(now(), 'YYYYMMDDHH24MISS');

  if p_qty_delta > 0 then
    if p_unit_cost is not null and p_unit_cost > 0 then
      v_cost := p_unit_cost;
    else
      select unit_cost into v_cost
      from public.inventory_batches
      where product_id = p_product_id and variant_id = p_variant_id
      order by date_received desc, created_at desc
      limit 1;
      v_cost := coalesce(v_cost, 0);
    end if;

    v_lot_id := 'lot-' || substr(gen_random_uuid()::text, 1, 8);
    insert into public.inventory_batches (
      id, product_id, variant_id, sku, batch_code, source, date_received,
      initial_qty, remaining_qty, unit_cost, is_test
    ) values (
      v_lot_id, p_product_id, p_variant_id, v_sku, 'ADJ-' || v_sku, 'Adjustment', now(),
      p_qty_delta, p_qty_delta, v_cost, coalesce(p_is_test, false)
    );

    perform private.sync_product_variant_stock(p_product_id);

    insert into public.stock_movements (
      product_id, variant_id, sku, batch_id, reference, qty, movement_type, reason, actor_email, is_test
    ) values (
      p_product_id, p_variant_id, v_sku, v_lot_id, v_ref,
      p_qty_delta, 'adjustment', v_reason, v_email, coalesce(p_is_test, false)
    );
  else
    perform private.deduct_stock_fifo(
      p_product_id, p_variant_id, abs(p_qty_delta), v_ref, '', 'adjustment', v_reason, v_email, coalesce(p_is_test, false)
    );
  end if;

  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.adjust_stock(text, text, text, integer, text, numeric, boolean) from public;
grant execute on function public.adjust_stock(text, text, text, integer, text, numeric, boolean) to anon, authenticated;

-- 6. RPC: process_sale_fifo (used by online order acceptance and walk-in sales)
create or replace function public.process_sale_fifo(
  p_token text,
  p_reference text,
  p_items jsonb,
  p_reason text default 'Sale',
  p_is_test boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text;
  v_item jsonb;
  v_cogs numeric := 0;
  v_item_cost numeric;
begin
  v_email := private.portal_email(p_token);

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one item is required.';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_item_cost := private.deduct_stock_fifo(
      v_item->>'product_id',
      coalesce(nullif(v_item->>'variant_id', ''), 'v1'),
      coalesce((v_item->>'qty')::integer, 0),
      p_reference,
      coalesce(v_item->>'order_item_id', ''),
      'sale',
      p_reason,
      v_email,
      coalesce(p_is_test, false)
    );
    v_cogs := v_cogs + v_item_cost;
  end loop;

  return jsonb_build_object('ok', true, 'cogs', v_cogs);
end $$;

revoke all on function public.process_sale_fifo(text, text, jsonb, text, boolean) from public;
grant execute on function public.process_sale_fifo(text, text, jsonb, text, boolean) to anon, authenticated;

-- 7. RPC: cancel_order_fifo (restores lots once; rejects second cancel)
create or replace function public.cancel_order_fifo(
  p_token text,
  p_order_id text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text;
  v_restored integer;
begin
  v_email := private.portal_email(p_token);
  v_restored := private.restore_order_lots(p_order_id, v_email);
  return jsonb_build_object('ok', true, 'restored_qty', v_restored);
end $$;

revoke all on function public.cancel_order_fifo(text, text) from public;
grant execute on function public.cancel_order_fifo(text, text) to anon, authenticated;

-- 8. Update portal_change_order to restore lots on cancel and never change stock on refund
create or replace function public.portal_change_order(
  token text,
  order_id text,
  prior_status text,
  next_status text,
  shipping_courier text default '',
  tracking text default ''
)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_who text;
begin
  v_who := private.portal_email(token);
  if next_status = 'shipped' and (nullif(trim(shipping_courier),'') is null or nullif(trim(tracking),'') is null) then
    raise exception 'Enter a courier and tracking number.';
  end if;
  update public.orders set status = next_status,
    courier = case when next_status = 'shipped' then trim(shipping_courier) else courier end,
    tracking_number = case when next_status = 'shipped' then trim(tracking) else tracking_number end
  where id = order_id and status = prior_status and (status,next_status) in (
    ('pending','processing'),('pending','cancelled'),('processing','shipped'),('processing','cancelled'),
    ('shipped','delivered'),('delivered','refunded'),('cancelled','refunded'));
  if not found then raise exception 'Order changed or this action is unavailable. Refresh and try again.'; end if;

  if next_status = 'cancelled' then
    perform private.restore_order_lots(order_id, v_who);
  end if;
end $$;
