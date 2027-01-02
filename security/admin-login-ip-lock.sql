BEGIN;

ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.admin_login_ip_failures (
  ip_hash text PRIMARY KEY CHECK (ip_hash ~ '^[a-f0-9]{64}$'),
  failures smallint NOT NULL CHECK (failures BETWEEN 1 AND 8),
  window_ends_at timestamptz NOT NULL,
  blocked_until timestamptz
);

ALTER TABLE public.admin_login_ip_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_login_ip_failures FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_login_ip_failures TO service_role;
CREATE INDEX IF NOT EXISTS admin_login_ip_expiration
  ON public.admin_login_ip_failures ((coalesce(blocked_until, window_ends_at)));

CREATE OR REPLACE FUNCTION public.dama_login_ip_block(p_ip_hash text, p_record_failure boolean)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  checked_at timestamptz := clock_timestamp();
  ban_end timestamptz;
BEGIN
  IF p_ip_hash IS NULL OR p_ip_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid_ip_hash';
  END IF;

  IF p_record_failure THEN
    INSERT INTO public.admin_login_ip_failures AS existing (ip_hash, failures, window_ends_at)
      VALUES (p_ip_hash, 1, checked_at + interval '1 hour')
    ON CONFLICT (ip_hash) DO UPDATE SET
      failures = CASE
        WHEN existing.blocked_until > checked_at THEN existing.failures
        WHEN existing.window_ends_at <= checked_at OR existing.blocked_until IS NOT NULL THEN 1
        ELSE least(existing.failures + 1, 8)
      END,
      window_ends_at = CASE
        WHEN existing.blocked_until > checked_at THEN existing.window_ends_at
        WHEN existing.window_ends_at <= checked_at OR existing.blocked_until IS NOT NULL THEN checked_at + interval '1 hour'
        ELSE existing.window_ends_at
      END,
      blocked_until = CASE
        WHEN existing.blocked_until > checked_at THEN existing.blocked_until
        WHEN existing.window_ends_at > checked_at AND existing.blocked_until IS NULL AND existing.failures = 7
          THEN clock_timestamp() + interval '1 hour'
        ELSE NULL
      END
    RETURNING blocked_until INTO ban_end;
    WITH expired AS (
      SELECT ip_hash FROM public.admin_login_ip_failures
       WHERE coalesce(blocked_until, window_ends_at) <= checked_at AND ip_hash <> p_ip_hash
       ORDER BY coalesce(blocked_until, window_ends_at) LIMIT 8 FOR UPDATE SKIP LOCKED
    )
    DELETE FROM public.admin_login_ip_failures AS failures USING expired
     WHERE failures.ip_hash = expired.ip_hash;

  ELSE
    SELECT blocked_until INTO ban_end FROM public.admin_login_ip_failures WHERE ip_hash = p_ip_hash;
  END IF;

  RETURN greatest(0, ceil(extract(epoch FROM ban_end - clock_timestamp()))::integer);
END $$;

REVOKE ALL ON FUNCTION public.dama_login_ip_block(text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dama_login_ip_block(text,boolean) TO service_role;

COMMIT;
