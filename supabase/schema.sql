-- ============================================================================
-- KOVA E-Commerce Storefront — Phase B Step 1: Database Schema & Strict RLS
-- File: supabase/schema.sql
--
-- Idempotent PostgreSQL / Supabase DDL covering:
--   1. Core tables (products, promo_codes, orders, subscribers, admin_users, site_config)
--   2. Security helper (public.is_admin() SECURITY DEFINER)
--   3. Strict Row-Level Security (RLS) & least-privilege grants on every table
--   4. Immutability, normalization, and stock-restore triggers
--   5. Guest order lookup RPC (lookup_order)
--   6. Storage bucket (product-images) + Realtime publication
--
-- Note:
--   - 13-product seed migration will be delivered in Step 2.
--   - submit_order & validate_promo_code RPCs will be delivered in Steps 3 & 4.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. TABLES & CONSTRAINTS
-- ----------------------------------------------------------------------------

-- 1.1 Products Catalog (supports all 13 KOVA products + bundle metadata)
-- Note: Hard DELETE is restricted to service_role; Admin UI performs soft-delete (active = false).
CREATE TABLE IF NOT EXISTS public.products (
  id             text PRIMARY KEY DEFAULT ('kv-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)) CHECK (id ~ '^[a-z0-9-]+$'),
  slug           text UNIQUE NOT NULL CHECK (length(trim(slug)) > 0),
  sku            text UNIQUE CHECK (sku IS NULL OR length(trim(sku)) > 0),
  title          text NOT NULL CHECK (length(trim(title)) > 0),
  description    text NOT NULL DEFAULT '',
  category       text NOT NULL CHECK (length(trim(category)) > 0),
  price_usd      numeric(10,2) NOT NULL CHECK (price_usd >= 0),
  sale_price_usd numeric(10,2) CHECK (sale_price_usd IS NULL OR (sale_price_usd >= 0 AND sale_price_usd < price_usd)),
  on_sale        boolean NOT NULL DEFAULT false,
  stock          int NOT NULL DEFAULT 0 CHECK (stock >= 0),
  image_url      text,
  rating         numeric(2,1) NOT NULL DEFAULT 5.0 CHECK (rating >= 0 AND rating <= 5),
  reviews        int NOT NULL DEFAULT 0 CHECK (reviews >= 0),
  badge          text,
  colors         jsonb NOT NULL DEFAULT '[]'::jsonb,
  options        jsonb NOT NULL DEFAULT '[]'::jsonb,
  specs          jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_bundle      boolean NOT NULL DEFAULT false,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_on_sale_price_chk CHECK (on_sale = false OR sale_price_usd IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS products_active_category_idx
  ON public.products (active, category);

-- 1.2 Promo Codes (Admin-only direct access; public checks go via validate_promo_code RPC)
CREATE TABLE IF NOT EXISTS public.promo_codes (
  code             text PRIMARY KEY CHECK (code = upper(trim(code)) AND length(trim(code)) > 0),
  discount_percent numeric(5,2) NOT NULL CHECK (discount_percent > 0 AND discount_percent <= 100),
  min_order_usd    numeric(10,2) NOT NULL DEFAULT 0 CHECK (min_order_usd >= 0),
  max_uses         int CHECK (max_uses IS NULL OR max_uses > 0),
  current_uses     int NOT NULL DEFAULT 0 CHECK (current_uses >= 0),
  active           boolean NOT NULL DEFAULT true,
  expires_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- 1.3 Orders (Immutable financial & item snapshots; no direct public INSERT or SELECT)
CREATE TABLE IF NOT EXISTS public.orders (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number           text UNIQUE NOT NULL CHECK (order_number ~ '^KOVA-\d{8}-\d{4,6}$'),
  customer_name          text NOT NULL CHECK (length(trim(customer_name)) > 0),
  customer_email         text NOT NULL CHECK (customer_email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$'),
  customer_phone         text,
  shipping_address       jsonb NOT NULL,
  items_json             jsonb NOT NULL CHECK (jsonb_typeof(items_json) = 'array' AND jsonb_array_length(items_json) > 0),
  promo_code             text,
  payment_method         text NOT NULL CHECK (payment_method IN ('stripe', 'paypal', 'razorpay', 'cod')),
  subtotal_usd           numeric(10,2) NOT NULL CHECK (subtotal_usd >= 0),
  discount_usd           numeric(10,2) NOT NULL DEFAULT 0 CHECK (discount_usd >= 0),
  shipping_usd           numeric(10,2) NOT NULL DEFAULT 0 CHECK (shipping_usd >= 0),
  total_usd              numeric(10,2) NOT NULL CHECK (total_usd >= 0),
  display_currency       text NOT NULL CHECK (display_currency IN ('USD', 'INR')),
  exchange_rate_snapshot numeric(10,4) NOT NULL CHECK (exchange_rate_snapshot > 0),
  display_total          numeric(10,2) NOT NULL CHECK (display_total >= 0),
  status                 text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'shipped', 'delivered', 'cancelled', 'refunded')),
  payment_ref            text,
  stock_restored         boolean NOT NULL DEFAULT false,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orders_inr_rate_chk CHECK (display_currency <> 'INR' OR exchange_rate_snapshot > 1)
);

CREATE INDEX IF NOT EXISTS orders_status_created_idx
  ON public.orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS orders_number_email_idx
  ON public.orders (upper(order_number), lower(customer_email));

-- 1.4 Newsletter Subscribers (case-insensitive uniqueness enforced via expression index -> SQLSTATE 23505)
CREATE TABLE IF NOT EXISTS public.subscribers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email      text NOT NULL CHECK (email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS subscribers_email_lower_uq
  ON public.subscribers (lower(email));

-- 1.5 Admin Users (NO public policies; managed strictly via SQL Editor / service_role)
CREATE TABLE IF NOT EXISTS public.admin_users (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 1.6 Singleton Site Configuration
CREATE TABLE IF NOT EXISTS public.site_config (
  id                          int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  sale_ends_at                timestamptz,
  announcement                text,
  usd_to_inr                  numeric(10,4) NOT NULL DEFAULT 84.0000 CHECK (usd_to_inr > 0),
  free_shipping_threshold_usd numeric(10,2) NOT NULL DEFAULT 100.00 CHECK (free_shipping_threshold_usd >= 0),
  flat_shipping_usd           numeric(10,2) NOT NULL DEFAULT 12.00 CHECK (flat_shipping_usd >= 0),
  image_upload_quality        int NOT NULL DEFAULT 85 CHECK (image_upload_quality BETWEEN 50 AND 100),
  updated_at                  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.site_config (id, sale_ends_at, announcement, usd_to_inr, free_shipping_threshold_usd, flat_shipping_usd, image_upload_quality)
VALUES (
  1,
  '2026-12-31T23:59:59Z',
  'Free Express Shipping over {THRESHOLD} | Use code KOVA15 for 15% off',
  84.0000,
  100.00,
  12.00,
  85
)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. SECURITY HELPER FUNCTION
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_users
    WHERE user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. ROW-LEVEL SECURITY (ENABLE ON EVERY TABLE) & LEAST-PRIVILEGE GRANTS
-- ----------------------------------------------------------------------------

ALTER TABLE public.products     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promo_codes  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscribers  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_config  ENABLE ROW LEVEL SECURITY;

-- 3.1 admin_users: zero policies, zero direct access for anon/authenticated
REVOKE ALL ON TABLE public.admin_users FROM PUBLIC, anon, authenticated;

-- 3.2 products: public reads active rows; admins read all and insert/update (soft-delete via active=false; hard DELETE restricted to service_role)
REVOKE ALL ON TABLE public.products FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.products TO anon, authenticated;
GRANT INSERT, UPDATE ON TABLE public.products TO authenticated;

DROP POLICY IF EXISTS products_public_select ON public.products;
CREATE POLICY products_public_select
  ON public.products
  FOR SELECT
  TO anon, authenticated
  USING (active = true OR public.is_admin());

DROP POLICY IF EXISTS products_admin_insert ON public.products;
CREATE POLICY products_admin_insert
  ON public.products
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS products_admin_update ON public.products;
CREATE POLICY products_admin_update
  ON public.products
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Drop any prior authenticated DELETE policy; hard deletion is restricted to service_role only
DROP POLICY IF EXISTS products_admin_delete ON public.products;

-- 3.3 promo_codes: strictly admin-only (never expose active promo list to anon SELECT)
REVOKE ALL ON TABLE public.promo_codes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.promo_codes TO authenticated;

DROP POLICY IF EXISTS promo_codes_admin_all ON public.promo_codes;
CREATE POLICY promo_codes_admin_all
  ON public.promo_codes
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 3.4 subscribers: public INSERT (validated email); admin-only SELECT/UPDATE/DELETE
REVOKE ALL ON TABLE public.subscribers FROM PUBLIC, anon, authenticated;
GRANT INSERT ON TABLE public.subscribers TO anon, authenticated;
GRANT SELECT, UPDATE, DELETE ON TABLE public.subscribers TO authenticated;

DROP POLICY IF EXISTS subscribers_public_insert ON public.subscribers;
CREATE POLICY subscribers_public_insert
  ON public.subscribers
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (lower(trim(email)) ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$');

DROP POLICY IF EXISTS subscribers_admin_select ON public.subscribers;
CREATE POLICY subscribers_admin_select
  ON public.subscribers
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS subscribers_admin_update ON public.subscribers;
CREATE POLICY subscribers_admin_update
  ON public.subscribers
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS subscribers_admin_delete ON public.subscribers;
CREATE POLICY subscribers_admin_delete
  ON public.subscribers
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 3.5 orders: zero direct public SELECT/INSERT; admins may SELECT and UPDATE status/payment_ref only
REVOKE ALL ON TABLE public.orders FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE public.orders TO authenticated;

DROP POLICY IF EXISTS orders_admin_select ON public.orders;
CREATE POLICY orders_admin_select
  ON public.orders
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS orders_admin_update ON public.orders;
CREATE POLICY orders_admin_update
  ON public.orders
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 3.6 site_config: public SELECT; admin-only UPDATE
REVOKE ALL ON TABLE public.site_config FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.site_config TO anon, authenticated;
GRANT UPDATE ON TABLE public.site_config TO authenticated;

DROP POLICY IF EXISTS site_config_public_select ON public.site_config;
CREATE POLICY site_config_public_select
  ON public.site_config
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS site_config_admin_update ON public.site_config;
CREATE POLICY site_config_admin_update
  ON public.site_config
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4. TRIGGERS (TIMESTAMPS, NORMALIZATION, ORDER IMMUTABILITY & STOCK RESTORE)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_touch_updated_at ON public.products;
CREATE TRIGGER trg_products_touch_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_site_config_touch_updated_at ON public.site_config;
CREATE TRIGGER trg_site_config_touch_updated_at
  BEFORE UPDATE ON public.site_config
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

CREATE OR REPLACE FUNCTION public.normalize_promo_code()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.code := upper(trim(NEW.code));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_promo_codes_normalize ON public.promo_codes;
CREATE TRIGGER trg_promo_codes_normalize
  BEFORE INSERT OR UPDATE ON public.promo_codes
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_promo_code();

CREATE OR REPLACE FUNCTION public.normalize_subscriber_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.email := lower(trim(NEW.email));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_subscribers_normalize ON public.subscribers;
CREATE TRIGGER trg_subscribers_normalize
  BEFORE INSERT OR UPDATE ON public.subscribers
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_subscriber_email();

-- Order Immutability + Safe First-Time Cancellation Stock Restore
CREATE OR REPLACE FUNCTION public.enforce_order_immutability_and_stock_restore()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_pid_text text;
  v_qty int;
BEGIN
  -- Reject any attempt to tamper with server-computed pricing, items, or customer snapshot
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.order_number IS DISTINCT FROM OLD.order_number
     OR NEW.customer_name IS DISTINCT FROM OLD.customer_name
     OR NEW.customer_email IS DISTINCT FROM OLD.customer_email
     OR NEW.customer_phone IS DISTINCT FROM OLD.customer_phone
     OR NEW.shipping_address IS DISTINCT FROM OLD.shipping_address
     OR NEW.items_json IS DISTINCT FROM OLD.items_json
     OR NEW.promo_code IS DISTINCT FROM OLD.promo_code
     OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
     OR NEW.subtotal_usd IS DISTINCT FROM OLD.subtotal_usd
     OR NEW.discount_usd IS DISTINCT FROM OLD.discount_usd
     OR NEW.shipping_usd IS DISTINCT FROM OLD.shipping_usd
     OR NEW.total_usd IS DISTINCT FROM OLD.total_usd
     OR NEW.display_currency IS DISTINCT FROM OLD.display_currency
     OR NEW.exchange_rate_snapshot IS DISTINCT FROM OLD.exchange_rate_snapshot
     OR NEW.display_total IS DISTINCT FROM OLD.display_total
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Order financial totals, items, and customer snapshots are immutable.'
      USING ERRCODE = '42501';
  END IF;

  -- Reject transitions out of terminal states (cancelled / refunded)
  IF OLD.status IN ('cancelled', 'refunded') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Orders in terminal status "%" cannot transition to "%".', OLD.status, NEW.status
      USING ERRCODE = '42501';
  END IF;

  -- Prevent caller from manually altering stock_restored flag
  NEW.stock_restored := OLD.stock_restored;

  -- Restore stock once if transitioning from pending/paid -> cancelled for the first time
  IF OLD.status IN ('pending', 'paid')
     AND NEW.status = 'cancelled'
     AND OLD.stock_restored = false THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(OLD.items_json)
    LOOP
      v_pid_text := v_item->>'product_id';
      v_qty := COALESCE((v_item->>'qty')::int, 0);
      IF v_qty > 0 AND v_pid_text ~ '^[a-z0-9-]+$' THEN
        UPDATE public.products
        SET stock = stock + v_qty
        WHERE id = v_pid_text::text;
      END IF;
    END LOOP;
    NEW.stock_restored := true;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_immutability ON public.orders;
CREATE TRIGGER trg_orders_immutability
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_order_immutability_and_stock_restore();

-- ----------------------------------------------------------------------------
-- 5. GUEST ORDER LOOKUP RPC
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.lookup_order(p_order_number text, p_email text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_clean_number text := upper(trim(COALESCE(p_order_number, '')));
  v_clean_email  text := lower(trim(COALESCE(p_email, '')));
BEGIN
  IF v_clean_number = '' OR v_clean_email = '' THEN
    RETURN NULL;
  END IF;

  SELECT *
  INTO v_order
  FROM public.orders
  WHERE upper(order_number) = v_clean_number
    AND lower(customer_email) = v_clean_email
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Return strictly non-sensitive order summary (excludes shipping_address, phone, payment_ref)
  RETURN jsonb_build_object(
    'order_number',           v_order.order_number,
    'status',                 v_order.status,
    'payment_method',         v_order.payment_method,
    'promo_code',             v_order.promo_code,
    'subtotal_usd',           v_order.subtotal_usd,
    'discount_usd',           v_order.discount_usd,
    'shipping_usd',           v_order.shipping_usd,
    'total_usd',              v_order.total_usd,
    'display_currency',       v_order.display_currency,
    'exchange_rate_snapshot', v_order.exchange_rate_snapshot,
    'display_total',          v_order.display_total,
    'items_json',             v_order.items_json,
    'created_at',             v_order.created_at,
    'updated_at',             v_order.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_order(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_order(text, text) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. STORAGE BUCKET (product-images) & REALTIME PUBLICATION
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'product-images',
  'product-images',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS product_images_public_read ON storage.objects;
CREATE POLICY product_images_public_read
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS product_images_admin_insert ON storage.objects;
CREATE POLICY product_images_admin_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'product-images'
    AND auth.role() = 'authenticated'
    AND public.is_admin()
  );

DROP POLICY IF EXISTS product_images_admin_update ON storage.objects;
CREATE POLICY product_images_admin_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'product-images'
    AND auth.role() = 'authenticated'
    AND public.is_admin()
  )
  WITH CHECK (
    bucket_id = 'product-images'
    AND auth.role() = 'authenticated'
    AND public.is_admin()
  );

DROP POLICY IF EXISTS product_images_admin_delete ON storage.objects;
CREATE POLICY product_images_admin_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'product-images'
    AND auth.role() = 'authenticated'
    AND public.is_admin()
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'products'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.products;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'site_config'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.site_config;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'orders'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
    END IF;
  END IF;
END $$;
