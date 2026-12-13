-- Prompt 1: Suppliers table, validation constraints, product supplier_id, and DB-enforced Owner-only writes
-- Additive and idempotent migration

-- 1. Create suppliers table if not exists
create table if not exists public.suppliers (
  id text primary key default ('sup-' || substr(gen_random_uuid()::text, 1, 8)),
  name text not null,
  contact_person text not null default '',
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  province text not null default '',
  city text not null default '',
  barangay text not null default '',
  street text not null default '',
  zip text not null default '',
  inbound_courier text not null default 'J&T Express',
  linked_brands text not null default '',
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Additive columns in case table already existed
alter table public.suppliers
  add column if not exists contact_person text not null default '',
  add column if not exists phone text not null default '',
  add column if not exists email text not null default '',
  add column if not exists address text not null default '',
  add column if not exists province text not null default '',
  add column if not exists city text not null default '',
  add column if not exists barangay text not null default '',
  add column if not exists street text not null default '',
  add column if not exists zip text not null default '',
  add column if not exists inbound_courier text not null default 'J&T Express',
  add column if not exists linked_brands text not null default '',
  add column if not exists is_test boolean not null default false,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

-- 2. Normalize any existing +63 phone numbers to 09 format
update public.suppliers
set phone = regexp_replace(regexp_replace(phone, '[\s\-]', '', 'g'), '^\+63', '0')
where phone ~ '^\s*\+63';

-- 3. Add CHECK constraint for 11-digit 09 phone (NOT VALID so legacy rows do not block)
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'suppliers_phone_ph_check'
  ) then
    alter table public.suppliers
      add constraint suppliers_phone_ph_check
      check (phone ~ '^09[0-9]{9}$') not valid;
  end if;
end $$;

-- 4. Add supplier_id to products
alter table public.products
  add column if not exists supplier_id text references public.suppliers(id) on delete set null;

create index if not exists idx_products_supplier_id on public.products (supplier_id);

-- 5. Ensure admin_users has the portal accounts for role lookup
insert into public.admin_users (id, name, email, role)
values
  ('adm-001', 'Owner', 'admin@jacoh.com', 'admin'),
  ('adm-002', 'Staff', 'manager@jacoh.com', 'staff')
on conflict (email) do nothing;

-- 6. RLS on suppliers: SELECT allowed, direct browser INSERT/UPDATE/DELETE blocked
alter table public.suppliers enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'suppliers' and policyname = 'Allow public read suppliers'
  ) then
    create policy "Allow public read suppliers"
      on public.suppliers for select
      using (true);
  end if;
end $$;

-- 7. Helper: verify portal session token belongs to an owner/admin
create or replace function private.require_owner(p_token text)
returns text
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_email text;
  v_role text;
begin
  v_email := private.portal_email(p_token);
  select role into v_role
  from public.admin_users
  where lower(email) = lower(v_email)
  limit 1;

  if v_role is null or lower(v_role) not in ('owner', 'admin') then
    raise exception 'Only the store owner can perform this action.' using errcode = '42501';
  end if;

  return v_email;
end $$;

-- 8. Security definer RPC to add or edit a supplier (Owner only)
create or replace function public.upsert_supplier(
  p_token text,
  p_id text default null,
  p_name text default '',
  p_contact_person text default '',
  p_phone text default '',
  p_email text default '',
  p_province text default '',
  p_city text default '',
  p_barangay text default '',
  p_street text default '',
  p_zip text default '',
  p_inbound_courier text default '',
  p_linked_brands text default '',
  p_is_test boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_phone text;
  v_email text;
  v_name text;
  v_contact text;
  v_prov text;
  v_city text;
  v_brgy text;
  v_street text;
  v_zip text;
  v_courier text;
  v_addr text;
  v_id text;
  v_row public.suppliers;
begin
  perform private.require_owner(p_token);

  v_name := trim(coalesce(p_name, ''));
  if v_name = '' then
    raise exception 'Supplier name is required.';
  end if;

  v_contact := trim(coalesce(p_contact_person, ''));
  if v_contact = '' then
    raise exception 'Contact person is required.';
  end if;

  v_phone := regexp_replace(coalesce(p_phone, ''), '[\s\-]', '', 'g');
  v_phone := regexp_replace(v_phone, '^\+63', '0');
  if v_phone !~ '^09[0-9]{9}$' then
    raise exception 'Phone number must be exactly 11 digits starting with 09.';
  end if;

  v_email := trim(coalesce(p_email, ''));
  if v_email = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Please enter a valid email address.';
  end if;

  v_prov := trim(coalesce(p_province, ''));
  v_city := trim(coalesce(p_city, ''));
  v_brgy := trim(coalesce(p_barangay, ''));
  v_street := trim(coalesce(p_street, ''));
  v_zip := trim(coalesce(p_zip, ''));

  if v_prov = '' or v_city = '' or v_brgy = '' or v_street = '' then
    raise exception 'Complete address (street, barangay, city, and province) is required.';
  end if;

  v_courier := trim(coalesce(p_inbound_courier, ''));
  if v_courier not in ('J&T Express', 'LBC Express', 'Ninja Van') then
    raise exception 'Please select an allowed courier.';
  end if;

  v_addr := v_street || ', Brgy. ' || v_brgy || ', ' || v_city || ', ' || v_prov;
  if v_zip <> '' then
    v_addr := v_addr || ' ' || v_zip;
  end if;

  v_id := nullif(trim(coalesce(p_id, '')), '');

  if v_id is not null and exists (select 1 from public.suppliers where id = v_id) then
    update public.suppliers
    set
      name = v_name,
      contact_person = v_contact,
      phone = v_phone,
      email = v_email,
      address = v_addr,
      province = v_prov,
      city = v_city,
      barangay = v_brgy,
      street = v_street,
      zip = v_zip,
      inbound_courier = v_courier,
      linked_brands = trim(coalesce(p_linked_brands, '')),
      is_test = coalesce(p_is_test, is_test),
      updated_at = now()
    where id = v_id
    returning * into v_row;
  else
    if v_id is null then
      v_id := 'sup-' || substr(gen_random_uuid()::text, 1, 8);
    end if;
    insert into public.suppliers (
      id, name, contact_person, phone, email, address,
      province, city, barangay, street, zip,
      inbound_courier, linked_brands, is_test
    )
    values (
      v_id, v_name, v_contact, v_phone, v_email, v_addr,
      v_prov, v_city, v_brgy, v_street, v_zip,
      v_courier, trim(coalesce(p_linked_brands, '')), coalesce(p_is_test, false)
    )
    returning * into v_row;
  end if;

  return to_jsonb(v_row);
end $$;

revoke all on function public.upsert_supplier(text, text, text, text, text, text, text, text, text, text, text, text, text, boolean) from public;
grant execute on function public.upsert_supplier(text, text, text, text, text, text, text, text, text, text, text, text, text, boolean) to anon, authenticated;
