-- Prompt 4: Global low-stock threshold, shared DB view, and DB-driven bell notifications
-- Additive and idempotent migration

-- 1. Global store_settings table (default threshold = 5)
create table if not exists public.store_settings (
  id text primary key default 'default',
  low_stock_threshold integer not null default 5 check (low_stock_threshold >= 1),
  updated_at timestamptz not null default now()
);

insert into public.store_settings (id, low_stock_threshold)
values ('default', 5)
on conflict (id) do nothing;

alter table public.store_settings enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'store_settings' and policyname = 'Allow public read store_settings'
  ) then
    create policy "Allow public read store_settings"
      on public.store_settings for select
      using (true);
  end if;
end $$;

create or replace function public.update_low_stock_threshold(
  p_token text,
  p_threshold integer
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform private.require_owner(p_token);
  if p_threshold is null or p_threshold < 1 then
    raise exception 'Low stock threshold must be at least 1.';
  end if;

  insert into public.store_settings (id, low_stock_threshold, updated_at)
  values ('default', p_threshold, now())
  on conflict (id) do update
    set low_stock_threshold = excluded.low_stock_threshold,
        updated_at = now();

  return jsonb_build_object('ok', true, 'low_stock_threshold', p_threshold);
end $$;

revoke all on function public.update_low_stock_threshold(text, integer) from public;
grant execute on function public.update_low_stock_threshold(text, integer) to anon, authenticated;

-- 2. Notifications table (bell alerts created only by security definer DB functions)
create table if not exists public.notifications (
  id text primary key default ('notif-' || substr(gen_random_uuid()::text, 1, 8)),
  product_id text not null references public.products(id) on delete cascade,
  variant_id text not null,
  product_name text not null,
  variant_label text not null default '',
  sku text not null default '',
  supplier_name text not null default 'Unassigned',
  supplier_phone text not null default '',
  remaining_qty integer not null,
  state text not null check (state in ('Low Stock', 'Out of Stock')),
  cleared_at timestamptz,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_active on public.notifications (product_id, variant_id) where cleared_at is null;

alter table public.notifications enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'notifications' and policyname = 'Allow public read notifications'
  ) then
    create policy "Allow public read notifications"
      on public.notifications for select
      using (true);
  end if;
end $$;

-- 3. ONE shared calculation view for all screens (Dashboard, Inventory badge, Inventory header, Watch, Bell)
create or replace view public.low_stock_status as
with cfg as (
  select coalesce((select low_stock_threshold from public.store_settings where id = 'default'), 5) as threshold
),
variants_expanded as (
  select
    p.id as product_id,
    p.name as product_name,
    p.supplier_id,
    elem->>'id' as variant_id,
    coalesce(nullif(elem->>'label', ''), p.weight, 'Standard') as variant_label,
    coalesce(nullif(elem->>'sku', ''), p.sku) as sku
  from public.products p,
  lateral jsonb_array_elements(p.variants) elem
  where jsonb_typeof(p.variants) = 'array' and jsonb_array_length(p.variants) > 0
  union all
  select
    p.id as product_id,
    p.name as product_name,
    p.supplier_id,
    'v1' as variant_id,
    coalesce(nullif(p.weight, ''), 'Standard') as variant_label,
    p.sku as sku
  from public.products p
  where p.variants is null or jsonb_typeof(p.variants) <> 'array' or jsonb_array_length(p.variants) = 0
),
lot_sums as (
  select
    b.product_id,
    b.variant_id,
    coalesce(sum(b.remaining_qty), 0)::integer as on_hand
  from public.inventory_batches b
  group by b.product_id, b.variant_id
)
select
  v.product_id,
  v.product_name,
  v.variant_id,
  v.variant_label,
  v.sku,
  coalesce(ls.on_hand, 0) as on_hand,
  cfg.threshold,
  case
    when coalesce(ls.on_hand, 0) <= 0 then 'Out of Stock'
    when coalesce(ls.on_hand, 0) <= cfg.threshold then 'Low Stock'
    else 'In Stock'
  end as state,
  coalesce(s.id, '') as supplier_id,
  coalesce(s.name, 'Unassigned') as supplier_name,
  coalesce(s.phone, '') as supplier_phone,
  coalesce(s.inbound_courier, 'J&T Express') as supplier_courier
from variants_expanded v
cross join cfg
left join lot_sums ls on ls.product_id = v.product_id and ls.variant_id = v.variant_id
left join public.suppliers s on s.id = v.supplier_id;

grant select on public.low_stock_status to anon, authenticated;

-- 4. Security definer helper to create/update/clear notifications when stock changes
create or replace function private.sync_low_stock_notifications(
  p_product_id text,
  p_is_test boolean default false
)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row record;
  v_existing_id text;
begin
  for v_row in
    select * from public.low_stock_status where product_id = p_product_id
  loop
    select id into v_existing_id
    from public.notifications
    where product_id = v_row.product_id
      and variant_id = v_row.variant_id
      and cleared_at is null
    limit 1;

    if v_row.state in ('Low Stock', 'Out of Stock') then
      if v_existing_id is null then
        insert into public.notifications (
          product_id, variant_id, product_name, variant_label, sku,
          supplier_name, supplier_phone, remaining_qty, state, is_test
        ) values (
          v_row.product_id, v_row.variant_id, v_row.product_name, v_row.variant_label, v_row.sku,
          v_row.supplier_name, v_row.supplier_phone, v_row.on_hand, v_row.state, coalesce(p_is_test, false)
        );
      else
        update public.notifications
        set remaining_qty = v_row.on_hand,
            state = v_row.state,
            supplier_name = v_row.supplier_name,
            supplier_phone = v_row.supplier_phone
        where id = v_existing_id;
      end if;
    else
      if v_existing_id is not null then
        update public.notifications
        set cleared_at = now()
        where id = v_existing_id;
      end if;
    end if;
  end loop;
end $$;

-- 5. Hook sync_low_stock_notifications into sync_product_variant_stock (used by deduct, restore, adjust)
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
  v_has_test boolean := false;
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

  select exists(select 1 from public.inventory_batches where product_id = p_product_id and is_test = true)
  into v_has_test;

  perform private.sync_low_stock_notifications(p_product_id, v_has_test);
end $$;

-- 6. Also call sync_low_stock_notifications from receive_stock_order
create or replace function public.receive_stock_order(
  p_token text,
  p_order_id text,
  p_tracking_number text default ''
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text;
  v_role text;
  v_order record;
  v_item record;
  v_item_count integer := 0;
  v_rcv_id text;
  v_lot_id text;
  v_idx integer := 0;
begin
  v_email := private.require_owner(p_token);
  select coalesce(role, 'owner') into v_role
  from public.admin_users where lower(email) = lower(v_email) limit 1;

  select * into v_order
  from public.stock_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Stock order not found.';
  end if;

  if v_order.status <> 'Ordered' then
    raise exception 'Only Ordered stock orders can be received.';
  end if;

  for v_item in
    select * from public.stock_order_items where stock_order_id = p_order_id order by created_at, id
  loop
    v_item_count := v_item_count + 1;
    if v_item.unit_cost is null or v_item.unit_cost <= 0 then
      raise exception 'Every item must have a unit cost above 0 before receiving.';
    end if;

    v_idx := v_idx + 1;
    v_rcv_id := 'rcv-' || substr(gen_random_uuid()::text, 1, 8);
    v_lot_id := 'lot-' || substr(gen_random_uuid()::text, 1, 8);

    insert into public.stock_received (
      id, stock_order_id, stock_order_item_id, product_id, product_name,
      variant_id, variant_label, sku, supplier_id, supplier_name,
      courier, tracking_number, qty_received, unit_cost, date_received, is_test
    ) values (
      v_rcv_id, v_order.id, v_item.id, v_item.product_id, v_item.product_name,
      v_item.variant_id, v_item.variant_label, v_item.sku, v_order.supplier_id, v_order.supplier_name,
      v_order.courier, trim(coalesce(p_tracking_number, '')), v_item.ordered_qty, v_item.unit_cost, now(), v_order.is_test
    );

    insert into public.inventory_batches (
      id, product_id, variant_id, sku, batch_code, source, date_received,
      initial_qty, remaining_qty, unit_cost, received_row_id, is_test
    ) values (
      v_lot_id, v_item.product_id, v_item.variant_id, v_item.sku,
      'RCV-' || v_order.id || '-' || v_idx, 'Purchase order', now(),
      v_item.ordered_qty, v_item.ordered_qty, v_item.unit_cost, v_rcv_id, v_order.is_test
    );

    update public.stock_order_items
    set received_qty = ordered_qty
    where id = v_item.id;

    perform private.sync_product_variant_stock(v_item.product_id);

    insert into public.stock_movements (
      product_id, variant_id, sku, batch_id, reference, qty, movement_type, reason, actor_email, is_test
    ) values (
      v_item.product_id, v_item.variant_id, v_item.sku, v_lot_id, v_order.id,
      v_item.ordered_qty, 'receive', 'Received stock order ' || v_order.id, v_email, v_order.is_test
    );
  end loop;

  if v_item_count = 0 then
    raise exception 'Cannot receive a stock order with no items.';
  end if;

  update public.stock_orders
  set status = 'Received',
      tracking_number = trim(coalesce(p_tracking_number, '')),
      received_by = v_email,
      received_by_role = v_role,
      received_at = now()
  where id = p_order_id;

  insert into public.stock_order_history (
    stock_order_id, action, actor_email, actor_role, note, is_test
  ) values (
    p_order_id, 'received', v_email, v_role,
    case when trim(coalesce(p_tracking_number, '')) <> '' then 'Tracking: ' || trim(p_tracking_number) else 'Received in full' end,
    v_order.is_test
  );

  return jsonb_build_object('ok', true, 'order_id', p_order_id);
end $$;
