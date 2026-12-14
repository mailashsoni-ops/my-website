-- ============================================================================
-- KOVA E-Commerce Storefront — Phase B Step 4: validate_promo_code RPC
-- File: supabase/validate_promo_code.sql
--
-- Read-only, lock-free promo code verification RPC executable by anon &
-- authenticated. Never increments current_uses or leaks promo metadata.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.validate_promo_code(
  p_code         text,
  p_subtotal_usd numeric
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code         text := upper(trim(COALESCE(p_code, '')));
  v_subtotal     numeric := round(GREATEST(0.00, COALESCE(p_subtotal_usd, 0.00)), 2);
  v_promo        public.promo_codes%ROWTYPE;
  v_discount_usd numeric;
BEGIN
  IF v_code = '' THEN
    RETURN jsonb_build_object(
      'valid',  false,
      'code',   '',
      'reason', 'EMPTY_CODE'
    );
  END IF;

  SELECT *
  INTO v_promo
  FROM public.promo_codes
  WHERE code = v_code;

  IF NOT FOUND OR v_promo.active = false THEN
    RETURN jsonb_build_object(
      'valid',  false,
      'code',   v_code,
      'reason', 'PROMO_INVALID'
    );
  END IF;

  IF v_promo.expires_at IS NOT NULL AND v_promo.expires_at <= now() THEN
    RETURN jsonb_build_object(
      'valid',  false,
      'code',   v_promo.code,
      'reason', 'PROMO_EXPIRED'
    );
  END IF;

  IF v_promo.max_uses IS NOT NULL AND v_promo.current_uses >= v_promo.max_uses THEN
    RETURN jsonb_build_object(
      'valid',  false,
      'code',   v_promo.code,
      'reason', 'PROMO_MAX_USES'
    );
  END IF;

  IF v_subtotal < v_promo.min_order_usd THEN
    RETURN jsonb_build_object(
      'valid',         false,
      'code',          v_promo.code,
      'reason',        'PROMO_MIN_ORDER',
      'min_order_usd', v_promo.min_order_usd
    );
  END IF;

  v_discount_usd := LEAST(
    v_subtotal,
    GREATEST(0.00, round(v_subtotal * v_promo.discount_percent / 100.0, 2))
  );

  RETURN jsonb_build_object(
    'valid',            true,
    'code',             v_promo.code,
    'discount_percent', v_promo.discount_percent,
    'discount_usd',     v_discount_usd,
    'min_order_usd',    v_promo.min_order_usd
  );
END;
$$;

REVOKE ALL ON FUNCTION public.validate_promo_code(text, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_promo_code(text, numeric) TO anon, authenticated;
