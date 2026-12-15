-- =============================================================================
-- PayMongo Hosted Checkout (Test & Live Mode) Migration for Strand & Co.
-- IMPORTANT: Read carefully before running in Supabase > SQL Editor.
-- =============================================================================

-- 1. Add PayMongo tracking columns to public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'unpaid',
  ADD COLUMN IF NOT EXISTS paymongo_checkout_id text,
  ADD COLUMN IF NOT EXISTS paymongo_payment_id text,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS amount_paid numeric;

-- Ensure payment_status check constraint exists with all 5 allowed states
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_payment_status_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_payment_status_check
      CHECK (payment_status IN ('unpaid', 'paid', 'cancelled', 'expired', 'needs_refund_review'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_orders_paymongo_checkout_id
  ON public.orders (paymongo_checkout_id)
  WHERE paymongo_checkout_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_unpaid_online_cleanup
  ON public.orders (payment_status, created_at)
  WHERE payment_status = 'unpaid' AND paymongo_checkout_id IS NOT NULL;

-- 2. Webhook Events table (service_role only) for idempotency
CREATE TABLE IF NOT EXISTS public.paymongo_webhook_events (
  event_id text PRIMARY KEY,
  event_type text NOT NULL,
  order_id text,
  checkout_id text,
  processed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.paymongo_webhook_events ENABLE ROW LEVEL SECURITY;

-- 3. Protect payment columns from anon/authenticated on BOTH INSERT and UPDATE
CREATE OR REPLACE FUNCTION public.orders_protect_payment_columns_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Allow postgres / service_role / supabase_admin; block anon & authenticated from forging payment fields
  IF current_user IN ('anon', 'authenticated')
     OR COALESCE(auth.role(), '') IN ('anon', 'authenticated') THEN
    NEW.payment_status := 'unpaid';
    NEW.paymongo_checkout_id := NULL;
    NEW.paymongo_payment_id := NULL;
    NEW.paid_at := NULL;
    NEW.amount_paid := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.orders_protect_payment_columns_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated')
     OR COALESCE(auth.role(), '') IN ('anon', 'authenticated') THEN
    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
       OR NEW.paymongo_checkout_id IS DISTINCT FROM OLD.paymongo_checkout_id
       OR NEW.paymongo_payment_id IS DISTINCT FROM OLD.paymongo_payment_id
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
       OR NEW.amount_paid IS DISTINCT FROM OLD.amount_paid THEN
      RAISE EXCEPTION 'Payment status columns can only be updated by the server.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_protect_payment_insert ON public.orders;
CREATE TRIGGER trg_orders_protect_payment_insert
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.orders_protect_payment_columns_insert();

DROP TRIGGER IF EXISTS trg_orders_protect_payment_update ON public.orders;
CREATE TRIGGER trg_orders_protect_payment_update
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.orders_protect_payment_columns_update();

GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders, public.paymongo_webhook_events, public.products, public.customers TO service_role;
