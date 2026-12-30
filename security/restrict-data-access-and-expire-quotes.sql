BEGIN;

-- Existing application traffic reaches these tables through the Edge Function.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'admins', 'sessions', 'auth_attempts', 'products', 'product_variants',
    'offers', 'settings', 'page_backgrounds', 'mfa_recovery_codes',
    'security_rate_buckets', 'security_audit', 'order_quotes'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', relation);
  END LOOP;
END $$;

REVOKE ALL ON SEQUENCE public.security_audit_id_seq FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.dama_issue_quote(p_items jsonb, p_total_baisa bigint)
RETURNS TABLE (reference uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR
     p_total_baisa IS NULL OR p_total_baisa < 0 THEN
    RAISE EXCEPTION 'invalid_quote';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'invalid_quote';
  END IF;

  -- Expired references cannot be verified. Limit cleanup work on each quotation.
  WITH expired AS (
    SELECT q.reference FROM public.order_quotes AS q
    WHERE q.expires_at <= now()
    ORDER BY q.expires_at
    LIMIT 250
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.order_quotes AS q USING expired
    WHERE q.reference = expired.reference;

  RETURN QUERY INSERT INTO public.order_quotes AS q (items, total_baisa)
    VALUES (p_items, p_total_baisa)
    RETURNING q.reference, q.expires_at;
END;
$$;
REVOKE ALL ON FUNCTION public.dama_issue_quote(jsonb, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dama_issue_quote(jsonb, bigint) TO service_role;

COMMIT;
