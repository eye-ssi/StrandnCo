-- Prompt 2: Stock orders, stock order items, history, stock received, inventory batches (lots), and stock movements
-- Additive and idempotent migration

-- 1. Stock orders
create table if not exists public.stock_orders (
  id text primary key,
  supplier_id text not null references public.suppliers(id) on delete restrict,
  supplier_name text not null,
  courier text not null,
  tracking_number text not null default '',
  date_ordered date not null,
  expected_arrival date not null,
  notes text not null default '',
  status text not null default 'Ordered' check (status in ('Draft', 'Ordered', 'Received', 'Cancelled')),
  created_by text not null default '',
  created_by_role text not null default '',
  received_by text not null default '',
  received_by_role text not null default '',
  received_at timestamptz,
  cancel_reason text not null default '',
  cancelled_at timestamptz,
  cancelled_by text not null default '',
  cancelled_by_role text not null default '',
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

-- 2. Stock order items
create table if not exists public.stock_order_items (
  id text primary key default ('soi-' || substr(gen_random_uuid()::text, 1, 8)),
  stock_order_id text not null references public.stock_orders(id) on delete cascade,
  product_id text not null references public.products(id) on delete restrict,
  product_name text not null,
  variant_id text not null,
  variant_label text not null default '',
  sku text not null default '',
  ordered_qty integer not null check (ordered_qty > 0),
  received_qty integer not null default 0 check (received_qty >= 0),
  unit_cost numeric(12, 2) not null,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'stock_order_items_unit_cost_check'
  ) then
    alter table public.stock_order_items
      add constraint stock_order_items_unit_cost_check
      check (unit_cost > 0) not valid;
  end if;
end $$;

create index if not exists idx_stock_order_items_order_id on public.stock_order_items (stock_order_id);

-- 3. Stock order history
create table if not exists public.stock_order_history (
  id text primary key default ('soh-' || substr(gen_random_uuid()::text, 1, 8)),
  stock_order_id text not null references public.stock_orders(id) on delete cascade,
  action text not null check (action in ('created', 'received', 'cancelled')),
  actor_email text not null default '',
  actor_role text not null default '',
  note text not null default '',
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_stock_order_history_order_id on public.stock_order_history (stock_order_id);

-- 4. Stock received
create table if not exists public.stock_received (
  id text primary key default ('rcv-' || substr(gen_random_uuid()::text, 1, 8)),
  stock_order_id text not null references public.stock_orders(id) on delete cascade,
  stock_order_item_id text references public.stock_order_items(id) on delete set null,
  product_id text not null references public.products(id) on delete restrict,
  product_name text not null,
  variant_id text not null,
  variant_label text not null default '',
  sku text not null default '',
  supplier_id text not null,
  supplier_name text not null,
  courier text not null,
  tracking_number text not null default '',
  qty_received integer not null check (qty_received > 0),
  unit_cost numeric(12, 2) not null default 0,
  date_received timestamptz not null default now(),
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

-- 5. Inventory batches (lots)
create table if not exists public.inventory_batches (
  id text primary key default ('lot-' || substr(gen_random_uuid()::text, 1, 8)),
  product_id text not null references public.products(id) on delete cascade,
  variant_id text not null,
  sku text not null default '',
  batch_code text not null,
  source text not null check (source in ('Purchase order', 'Opening', 'Adjustment')),
  date_received timestamptz not null default now(),
  initial_qty integer not null check (initial_qty >= 0),
  remaining_qty integer not null check (remaining_qty >= 0),
  unit_cost numeric(12, 2) not null default 0,
  received_row_id text references public.stock_received(id) on delete set null,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_inventory_batches_prod_var on public.inventory_batches (product_id, variant_id);

-- 6. Stock movements
create table if not exists public.stock_movements (
  id text primary key default ('mov-' || substr(gen_random_uuid()::text, 1, 8)),
  product_id text not null references public.products(id) on delete cascade,
  variant_id text not null,
  sku text not null default '',
  batch_id text references public.inventory_batches(id) on delete set null,
  reference text not null default '',
  qty integer not null,
  movement_type text not null check (movement_type in ('receive', 'sale', 'cancel_return', 'adjustment')),
  reason text not null default '',
  actor_email text not null default '',
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_stock_movements_prod_var on public.stock_movements (product_id, variant_id);

-- 7. RLS: SELECT only for browser; all writes via SECURITY DEFINER RPCs
alter table public.stock_orders enable row level security;
alter table public.stock_order_items enable row level security;
alter table public.stock_order_history enable row level security;
alter table public.stock_received enable row level security;
alter table public.inventory_batches enable row level security;
alter table public.stock_movements enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['stock_orders', 'stock_order_items', 'stock_order_history', 'stock_received', 'inventory_batches', 'stock_movements']
  loop
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t and policyname = 'Allow public read ' || t
    ) then
      execute format('create policy %I on public.%I for select using (true);', 'Allow public read ' || t, t);
    end if;
  end loop;
end $$;

-- 8. RPC: create_stock_order
create or replace function public.create_stock_order(
  p_token text,
  p_supplier_id text,
  p_courier text,
  p_date_ordered date,
  p_expected_arrival date,
  p_status text,
  p_notes text default '',
  p_items jsonb default '[]'::jsonb,
  p_is_test boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text;
  v_role text;
  v_sup record;
  v_po_id text;
  v_seq integer;
  v_item jsonb;
  v_prod record;
  v_var jsonb;
  v_var_id text;
  v_var_label text;
  v_var_sku text;
  v_qty integer;
  v_cost numeric(12, 2);
  v_item_count integer := 0;
begin
  v_email := private.require_owner(p_token);
  select coalesce(role, 'owner') into v_role
  from public.admin_users where lower(email) = lower(v_email) limit 1;

  if p_status not in ('Draft', 'Ordered') then
    raise exception 'Initial stock order status must be Draft or Ordered.';
  end if;

  if p_date_ordered is null or p_expected_arrival is null or p_expected_arrival < p_date_ordered then
    raise exception 'Expected arrival date cannot be earlier than the date ordered.';
  end if;

  if trim(coalesce(p_courier, '')) not in ('J&T Express', 'LBC Express', 'Ninja Van') then
    raise exception 'Please select an allowed courier.';
  end if;

  select * into v_sup from public.suppliers where id = p_supplier_id;
  if not found then
    raise exception 'Please select a valid supplier.';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Please add at least one product item with quantity above 0.';
  end if;

  select count(*) + 1 into v_seq from public.stock_orders;
  v_po_id := case when coalesce(p_is_test, false)
    then 'PO-TEST-' || to_char(now(), 'YYYYMMDDHH24MISS') || '-' || v_seq
    else 'PO-' || to_char(p_date_ordered, 'YYYY') || '-' || lpad(v_seq::text, 3, '0')
  end;
  while exists (select 1 from public.stock_orders where id = v_po_id) loop
    v_seq := v_seq + 1;
    v_po_id := case when coalesce(p_is_test, false)
      then 'PO-TEST-' || to_char(now(), 'YYYYMMDDHH24MISS') || '-' || v_seq
      else 'PO-' || to_char(p_date_ordered, 'YYYY') || '-' || lpad(v_seq::text, 3, '0')
    end;
  end loop;

  insert into public.stock_orders (
    id, supplier_id, supplier_name, courier, date_ordered, expected_arrival,
    notes, status, created_by, created_by_role, is_test
  ) values (
    v_po_id, v_sup.id, v_sup.name, trim(p_courier), p_date_ordered, p_expected_arrival,
    trim(coalesce(p_notes, '')), p_status, v_email, v_role, coalesce(p_is_test, false)
  );

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := coalesce((v_item->>'qty')::integer, 0);
    v_cost := coalesce((v_item->>'unit_cost')::numeric, 0);
    if v_qty <= 0 then
      raise exception 'Quantity must be greater than 0.';
    end if;
    if v_cost <= 0 then
      raise exception 'Unit cost is required and must be greater than 0.';
    end if;

    select * into v_prod from public.products where id = (v_item->>'product_id');
    if not found then
      raise exception 'Selected product was not found.';
    end if;

    v_var_id := coalesce(nullif(trim(v_item->>'variant_id'), ''), 'v1');
    select elem into v_var
    from jsonb_array_elements(coalesce(v_prod.variants, '[]'::jsonb)) elem
    where elem->>'id' = v_var_id
    limit 1;

    v_var_label := coalesce(nullif(v_var->>'label', ''), v_prod.weight, 'Standard');
    v_var_sku := coalesce(nullif(v_var->>'sku', ''), v_prod.sku, '');

    insert into public.stock_order_items (
      stock_order_id, product_id, product_name, variant_id, variant_label, sku,
      ordered_qty, received_qty, unit_cost, is_test
    ) values (
      v_po_id, v_prod.id, v_prod.name, v_var_id, v_var_label, v_var_sku,
      v_qty, 0, v_cost, coalesce(p_is_test, false)
    );
    v_item_count := v_item_count + 1;
  end loop;

  if v_item_count = 0 then
    raise exception 'Please add at least one item.';
  end if;

  insert into public.stock_order_history (
    stock_order_id, action, actor_email, actor_role, note, is_test
  ) values (
    v_po_id, 'created', v_email, v_role, 'Created as ' || p_status, coalesce(p_is_test, false)
  );

  return jsonb_build_object('ok', true, 'id', v_po_id);
end $$;

revoke all on function public.create_stock_order(text, text, text, date, date, text, text, jsonb, boolean) from public;
grant execute on function public.create_stock_order(text, text, text, date, date, text, text, jsonb, boolean) to anon, authenticated;

-- 9. RPC: receive_stock_order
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
  v_prod record;
  v_new_variants jsonb;
  v_new_total integer;
  v_found_var boolean;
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

    -- Keep loose stock in public.products (variants jsonb + total stock) and public.inventory in sync
    select * into v_prod from public.products where id = v_item.product_id for update;
    if found then
      v_found_var := false;
      if jsonb_typeof(v_prod.variants) = 'array' and jsonb_array_length(v_prod.variants) > 0 then
        select jsonb_agg(
          case
            when elem->>'id' = v_item.variant_id then
              jsonb_set(elem, '{stock}', to_jsonb(coalesce((elem->>'stock')::integer, 0) + v_item.ordered_qty))
            else elem
          end
        ) into v_new_variants
        from jsonb_array_elements(v_prod.variants) elem;

        select coalesce(sum((elem->>'stock')::integer), 0)
        into v_new_total
        from jsonb_array_elements(v_new_variants) elem;
      else
        v_new_variants := v_prod.variants;
        v_new_total := coalesce(v_prod.stock, 0) + v_item.ordered_qty;
      end if;

      update public.products
      set variants = coalesce(v_new_variants, variants),
          stock = v_new_total
      where id = v_item.product_id;

      update public.inventory
      set current_stock = v_new_total,
          last_restocked = now()
      where product_id = v_item.product_id;
    end if;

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

revoke all on function public.receive_stock_order(text, text, text) from public;
grant execute on function public.receive_stock_order(text, text, text) to anon, authenticated;

-- 10. RPC: cancel_stock_order
create or replace function public.cancel_stock_order(
  p_token text,
  p_order_id text,
  p_reason text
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
  v_reason text;
begin
  v_email := private.require_owner(p_token);
  select coalesce(role, 'owner') into v_role
  from public.admin_users where lower(email) = lower(v_email) limit 1;

  v_reason := trim(coalesce(p_reason, ''));
  if v_reason = '' then
    raise exception 'A cancellation reason is required.';
  end if;

  select * into v_order
  from public.stock_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Stock order not found.';
  end if;

  if v_order.status not in ('Draft', 'Ordered') then
    raise exception 'Only Draft or Ordered stock orders can be cancelled.';
  end if;

  update public.stock_orders
  set status = 'Cancelled',
      cancel_reason = v_reason,
      cancelled_at = now(),
      cancelled_by = v_email,
      cancelled_by_role = v_role
  where id = p_order_id;

  insert into public.stock_order_history (
    stock_order_id, action, actor_email, actor_role, note, is_test
  ) values (
    p_order_id, 'cancelled', v_email, v_role, v_reason, v_order.is_test
  );

  return jsonb_build_object('ok', true, 'order_id', p_order_id);
end $$;

revoke all on function public.cancel_stock_order(text, text, text) from public;
grant execute on function public.cancel_stock_order(text, text, text) to anon, authenticated;
