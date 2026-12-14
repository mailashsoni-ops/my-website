-- ============================================================================
-- KOVA E-Commerce Storefront — Phase B Step 3: submit_order RPC
-- File: supabase/submit_order.sql
--
-- Atomic, server-validated checkout RPC executable by anon & authenticated.
-- Never trusts client prices, discounts, shipping, or totals.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.submit_order(
  p_items            jsonb,
  p_customer_name    text,
  p_customer_email   text,
  p_customer_phone   text,
  p_shipping_address jsonb,
  p_payment_method   text,
  p_promo_code       text,
  p_display_currency text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name                   text := trim(COALESCE(p_customer_name, ''));
  v_email                  text := lower(trim(COALESCE(p_customer_email, '')));
  v_phone                  text := NULLIF(trim(COALESCE(p_customer_phone, '')), '');
  v_payment_method         text := lower(trim(COALESCE(p_payment_method, '')));
  v_currency               text := upper(trim(COALESCE(p_display_currency, '')));
  v_promo_code_input       text := NULLIF(upper(trim(COALESCE(p_promo_code, ''))), '');

  v_raw_item               jsonb;
  v_pid                    text;
  v_qty_text               text;
  v_qty_bigint             bigint;

  v_distinct_count         int;
  v_max_single_qty         int;
  v_pids                   text[];
  v_agg                    record;
  v_row_count              int;

  v_items_json             jsonb;
  v_subtotal_usd           numeric(10,2) := 0.00;
  v_discount_usd           numeric(10,2) := 0.00;
  v_shipping_usd           numeric(10,2) := 0.00;
  v_total_usd              numeric(10,2) := 0.00;
  v_display_total          numeric(10,2) := 0.00;
  v_applied_promo_code     text := NULL;

  v_usd_to_inr             numeric(10,4);
  v_free_threshold         numeric(10,2);
  v_flat_usd               numeric(10,2);
  v_promo                  public.promo_codes%ROWTYPE;

  v_order_number           text;
  v_attempts               int := 0;
  v_order                  public.orders%ROWTYPE;
BEGIN
  -- --------------------------------------------------------------------------
  -- 1. Validate customer details, shipping address, currency & payment pairing
  -- --------------------------------------------------------------------------
  IF v_name = '' THEN
    RAISE EXCEPTION 'Customer name is required'
      USING HINT = 'INVALID_CUSTOMER_NAME';
  END IF;

  IF v_email = '' OR v_email !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' THEN
    RAISE EXCEPTION 'Valid customer email is required'
      USING HINT = 'INVALID_EMAIL';
  END IF;

  IF p_shipping_address IS NULL
     OR jsonb_typeof(p_shipping_address) <> 'object'
     OR p_shipping_address = '{}'::jsonb THEN
    RAISE EXCEPTION 'Valid shipping address object is required'
      USING HINT = 'INVALID_SHIPPING_ADDRESS';
  END IF;

  -- Hardening 2: Require core shipping address fields
  IF trim(COALESCE(p_shipping_address->>'address', '')) = ''
     OR trim(COALESCE(p_shipping_address->>'city', '')) = ''
     OR trim(COALESCE(p_shipping_address->>'postal', '')) = ''
     OR trim(COALESCE(p_shipping_address->>'country', '')) = '' THEN
    RAISE EXCEPTION 'Shipping address must include address, city, postal, and country'
      USING HINT = 'INVALID_SHIPPING_ADDRESS';
  END IF;

  IF v_currency NOT IN ('USD', 'INR') THEN
    RAISE EXCEPTION 'Unsupported display currency: %', v_currency
      USING HINT = 'INVALID_CURRENCY';
  END IF;

  -- Requirement 6: Payment method x currency matrix
  IF NOT (
    (v_currency = 'USD' AND v_payment_method IN ('stripe', 'paypal'))
    OR
    (v_currency = 'INR' AND v_payment_method IN ('razorpay', 'cod'))
  ) THEN
    RAISE EXCEPTION 'Payment method "%" is not permitted for currency %', v_payment_method, v_currency
      USING HINT = 'PAYMENT_METHOD_MISMATCH';
  END IF;

  -- --------------------------------------------------------------------------
  -- 2. Validate & aggregate cart items (Req 1: <=50 distinct, <=100 per product)
  -- --------------------------------------------------------------------------
  IF p_items IS NULL
     OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart items are required'
      USING HINT = 'EMPTY_CART';
  END IF;

  IF jsonb_array_length(p_items) > 200 THEN
    RAISE EXCEPTION 'Too many cart line entries submitted'
      USING HINT = 'TOO_MANY_ITEMS';
  END IF;

  FOR v_raw_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF jsonb_typeof(v_raw_item) <> 'object' THEN
      RAISE EXCEPTION 'Each cart item must be an object'
        USING HINT = 'INVALID_ITEM';
    END IF;

    v_pid := trim(COALESCE(v_raw_item->>'product_id', v_raw_item->>'id', ''));
    IF v_pid = '' OR v_pid !~ '^[a-z0-9-]+$' THEN
      RAISE EXCEPTION 'Invalid product_id format'
        USING HINT = 'INVALID_ITEM';
    END IF;

    v_qty_text := trim(COALESCE(v_raw_item->>'qty', ''));
    IF v_qty_text !~ '^\d+$' THEN
      RAISE EXCEPTION 'Quantity must be a positive integer'
        USING HINT = 'INVALID_QTY';
    END IF;

    IF length(v_qty_text) > 6 THEN
      RAISE EXCEPTION 'Maximum quantity per product is 100'
        USING HINT = 'MAX_QTY_EXCEEDED';
    END IF;

    v_qty_bigint := v_qty_text::bigint;
    IF v_qty_bigint < 1 THEN
      RAISE EXCEPTION 'Quantity must be at least 1'
        USING HINT = 'INVALID_QTY';
    END IF;
    IF v_qty_bigint > 100 THEN
      RAISE EXCEPTION 'Maximum quantity per product is 100'
        USING HINT = 'MAX_QTY_EXCEEDED';
    END IF;

    -- Hardening 1: Enforce bounded variant/color/option string length
    IF length(COALESCE(v_raw_item->>'variant', v_raw_item->>'color', '')) > 200
       OR length(COALESCE(v_raw_item->>'color', '')) > 200
       OR length(COALESCE(v_raw_item->>'option', '')) > 200 THEN
      RAISE EXCEPTION 'Item variant, color, or option exceeds 200 characters'
        USING HINT = 'INVALID_ITEM';
    END IF;
  END LOOP;

  WITH parsed AS (
    SELECT
      trim(COALESCE(elem->>'product_id', elem->>'id', '')) AS product_id,
      (elem->>'qty')::int AS qty
    FROM jsonb_array_elements(p_items) AS elem
  ),
  agg AS (
    SELECT product_id, SUM(qty)::int AS total_qty
    FROM parsed
    GROUP BY product_id
  )
  SELECT
    COUNT(*)::int,
    COALESCE(MAX(total_qty), 0)::int,
    array_agg(product_id ORDER BY product_id)
  INTO v_distinct_count, v_max_single_qty, v_pids
  FROM agg;

  IF v_distinct_count IS NULL OR v_distinct_count = 0 THEN
    RAISE EXCEPTION 'Cart items are required'
      USING HINT = 'EMPTY_CART';
  END IF;

  IF v_distinct_count > 50 THEN
    RAISE EXCEPTION 'Maximum 50 distinct products allowed per order'
      USING HINT = 'TOO_MANY_ITEMS';
  END IF;

  IF v_max_single_qty > 100 THEN
    RAISE EXCEPTION 'Maximum quantity per product is 100'
      USING HINT = 'MAX_QTY_EXCEEDED';
  END IF;

  -- --------------------------------------------------------------------------
  -- 3. Verify all products exist/active, then lock in sorted order (Req 2)
  -- --------------------------------------------------------------------------
  -- Hardening 3: Clear error for non-existent or inactive product IDs
  IF EXISTS (
    SELECT 1
    FROM unnest(v_pids) AS pid
    WHERE NOT EXISTS (
      SELECT 1 FROM public.products WHERE id = pid AND active = true
    )
  ) THEN
    RAISE EXCEPTION 'One or more products do not exist or are inactive'
      USING HINT = 'INVALID_ITEM';
  END IF;

  PERFORM id
  FROM public.products
  WHERE id = ANY(v_pids)
  ORDER BY id
  FOR UPDATE;

  -- --------------------------------------------------------------------------
  -- 4. Atomic stock check & decrement per aggregated product_id (Req 4)
  -- --------------------------------------------------------------------------
  FOR v_agg IN
    WITH parsed AS (
      SELECT
        trim(COALESCE(elem->>'product_id', elem->>'id', '')) AS product_id,
        (elem->>'qty')::int AS qty
      FROM jsonb_array_elements(p_items) AS elem
    )
    SELECT product_id, SUM(qty)::int AS total_qty
    FROM parsed
    GROUP BY product_id
    ORDER BY product_id
  LOOP
    UPDATE public.products
    SET stock = stock - v_agg.total_qty
    WHERE id = v_agg.product_id
      AND stock >= v_agg.total_qty
      AND active = true;

    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count = 0 THEN
      RAISE EXCEPTION 'out_of_stock'
        USING HINT = 'OUT_OF_STOCK:' || v_agg.product_id;
    END IF;
  END LOOP;

  -- --------------------------------------------------------------------------
  -- 5. Compute server-side subtotal & items_json from DB prices (Req 3, 11)
  -- --------------------------------------------------------------------------
  WITH raw_lines AS (
    SELECT
      trim(COALESCE(elem->>'product_id', elem->>'id', '')) AS product_id,
      COALESCE(
        NULLIF(trim(elem->>'variant'), ''),
        NULLIF(trim(COALESCE(elem->>'color', '')) || ' / ' || trim(COALESCE(elem->>'option', '')), ' / '),
        'Standard'
      ) AS variant,
      (elem->>'qty')::int AS qty,
      ord
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
  ),
  grouped_lines AS (
    SELECT
      product_id,
      variant,
      SUM(qty)::int AS qty,
      MIN(ord) AS first_pos
    FROM raw_lines
    GROUP BY product_id, variant
  ),
  priced_lines AS (
    SELECT
      g.product_id,
      COALESCE(p.sku, upper(p.id)) AS sku,
      p.title,
      g.variant,
      g.qty,
      CASE
        WHEN p.on_sale THEN COALESCE(p.sale_price_usd, p.price_usd)
        ELSE p.price_usd
      END AS unit_price_usd,
      round(
        (CASE
          WHEN p.on_sale THEN COALESCE(p.sale_price_usd, p.price_usd)
          ELSE p.price_usd
        END) * g.qty,
        2
      ) AS line_total_usd,
      g.first_pos
    FROM grouped_lines g
    JOIN public.products p ON p.id = g.product_id
  )
  SELECT
    jsonb_agg(
      jsonb_build_object(
        'product_id',     product_id,
        'sku',            sku,
        'title',          title,
        'variant',        variant,
        'qty',            qty,
        'unit_price_usd', unit_price_usd,
        'line_total_usd', line_total_usd
      )
      ORDER BY first_pos
    ),
    COALESCE(round(SUM(line_total_usd), 2), 0.00)
  INTO v_items_json, v_subtotal_usd
  FROM priced_lines;

  -- --------------------------------------------------------------------------
  -- 6. Validate optional single promo code & increment usage atomically (Req 5)
  -- --------------------------------------------------------------------------
  IF v_promo_code_input IS NOT NULL THEN
    SELECT *
    INTO v_promo
    FROM public.promo_codes
    WHERE code = upper(trim(v_promo_code_input))
    FOR UPDATE;

    IF NOT FOUND OR v_promo.active = false THEN
      RAISE EXCEPTION 'Promo code is invalid or inactive'
        USING HINT = 'PROMO_INVALID';
    END IF;

    IF v_promo.expires_at IS NOT NULL AND v_promo.expires_at <= now() THEN
      RAISE EXCEPTION 'Promo code has expired'
        USING HINT = 'PROMO_EXPIRED';
    END IF;

    IF v_promo.max_uses IS NOT NULL AND v_promo.current_uses >= v_promo.max_uses THEN
      RAISE EXCEPTION 'Promo code max uses reached'
        USING HINT = 'PROMO_MAX_USES';
    END IF;

    IF v_subtotal_usd < v_promo.min_order_usd THEN
      RAISE EXCEPTION 'Subtotal does not meet promo minimum order'
        USING HINT = 'PROMO_MIN_ORDER:' || to_char(v_promo.min_order_usd, 'FM999999990.00');
    END IF;

    v_discount_usd := LEAST(
      v_subtotal_usd,
      GREATEST(0.00, round(v_subtotal_usd * (v_promo.discount_percent / 100.0), 2))
    );
    v_applied_promo_code := v_promo.code;

    UPDATE public.promo_codes
    SET current_uses = current_uses + 1
    WHERE code = v_promo.code;
  END IF;

  -- --------------------------------------------------------------------------
  -- 7. Load site_config FX & shipping thresholds, compute final totals (Req 7, 8)
  -- --------------------------------------------------------------------------
  SELECT usd_to_inr, free_shipping_threshold_usd, flat_shipping_usd
  INTO v_usd_to_inr, v_free_threshold, v_flat_usd
  FROM public.site_config
  WHERE id = 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Site configuration row missing'
      USING HINT = 'SITE_CONFIG_MISSING';
  END IF;

  v_shipping_usd := CASE
    WHEN (v_subtotal_usd - v_discount_usd) >= v_free_threshold THEN 0.00
    ELSE v_flat_usd
  END;

  v_total_usd := round((v_subtotal_usd - v_discount_usd) + v_shipping_usd, 2);
  v_display_total := CASE
    WHEN v_currency = 'INR' THEN round(v_total_usd * v_usd_to_inr, 2)
    ELSE round(v_total_usd, 2)
  END;

  -- --------------------------------------------------------------------------
  -- 8. Generate 6-digit CSPRNG KOVA-YYYYMMDD-XXXXXX with retry on collision
  -- --------------------------------------------------------------------------
  LOOP
    v_attempts := v_attempts + 1;
    v_order_number :=
      'KOVA-'
      || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD')
      || '-'
      || (
        (('x00000000' || encode(gen_random_bytes(4), 'hex'))::bit(64)::bigint % 900000) + 100000
      )::text;

    BEGIN
      INSERT INTO public.orders (
        order_number,
        customer_name,
        customer_email,
        customer_phone,
        shipping_address,
        items_json,
        promo_code,
        payment_method,
        subtotal_usd,
        discount_usd,
        shipping_usd,
        total_usd,
        display_currency,
        exchange_rate_snapshot,
        display_total,
        status
      )
      VALUES (
        v_order_number,
        v_name,
        v_email,
        v_phone,
        p_shipping_address,
        v_items_json,
        v_applied_promo_code,
        v_payment_method,
        v_subtotal_usd,
        v_discount_usd,
        v_shipping_usd,
        v_total_usd,
        v_currency,
        v_usd_to_inr,
        v_display_total,
        'pending'
      )
      RETURNING * INTO v_order;

      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        IF v_attempts >= 5 THEN
          RAISE EXCEPTION 'Unable to generate unique order number'
            USING HINT = 'ORDER_NUMBER_COLLISION';
        END IF;
    END;
  END LOOP;

  -- --------------------------------------------------------------------------
  -- 9. Return sanitized order summary (Req 12 — no shipping_address/payment_ref)
  -- --------------------------------------------------------------------------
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
    'created_at',             v_order.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_order(jsonb, text, text, text, jsonb, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_order(jsonb, text, text, text, jsonb, text, text, text) TO anon, authenticated;
