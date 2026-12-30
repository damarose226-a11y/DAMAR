-- REVIEW ONLY: apply to an isolated test database before approving production.
BEGIN;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS mfa_secret text;
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS mfa_pending text;
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS mfa_pending_until timestamptz;
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS mfa_last_step bigint NOT NULL DEFAULT -1;
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS credential_version uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS credential_version uuid;
-- Existing sessions intentionally require a new login after the approved rollout.
CREATE OR REPLACE FUNCTION public.dama_credential_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NEW.password_hash IS DISTINCT FROM OLD.password_hash OR NEW.mfa_secret IS DISTINCT FROM OLD.mfa_secret THEN
   NEW.credential_version=gen_random_uuid();
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dama_credential_changed ON public.admins;
CREATE TRIGGER dama_credential_changed BEFORE UPDATE ON public.admins FOR EACH ROW EXECUTE FUNCTION public.dama_credential_changed();
REVOKE ALL ON FUNCTION public.dama_credential_changed() FROM PUBLIC,anon,authenticated;
CREATE UNIQUE INDEX IF NOT EXISTS dama_single_owner ON public.admins(role) WHERE role='owner';
CREATE TABLE IF NOT EXISTS public.mfa_recovery_codes (
  admin_id uuid NOT NULL REFERENCES public.admins(id) ON DELETE CASCADE, code_hash text NOT NULL,
  PRIMARY KEY(admin_id,code_hash)
);
ALTER TABLE public.mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mfa_recovery_codes FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.mfa_recovery_codes TO service_role;
CREATE TABLE IF NOT EXISTS public.security_rate_buckets (
  bucket text PRIMARY KEY, hits integer NOT NULL, window_start timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS public.security_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor uuid, action text NOT NULL, target text, status integer NOT NULL, details jsonb
);
ALTER TABLE public.security_audit ADD COLUMN IF NOT EXISTS details jsonb;
CREATE TABLE IF NOT EXISTS public.order_quotes (
  reference uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
  items jsonb NOT NULL, total_baisa bigint NOT NULL CHECK(total_baisa >= 0)
);
CREATE INDEX IF NOT EXISTS security_audit_time ON public.security_audit(occurred_at);
CREATE INDEX IF NOT EXISTS order_quotes_expiry ON public.order_quotes(expires_at);
CREATE INDEX IF NOT EXISTS sessions_last_seen ON public.sessions(last_seen_at);
ALTER TABLE public.security_rate_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_quotes ENABLE ROW LEVEL SECURITY;
-- Application traffic goes through the service-role Edge Function; no public table access is required.
REVOKE ALL ON public.admins,public.sessions,public.auth_attempts,public.settings,public.page_backgrounds,
 public.products,public.product_variants,public.offers,public.security_rate_buckets,public.security_audit,public.order_quotes FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.security_rate_buckets,public.security_audit,public.order_quotes TO service_role;
GRANT USAGE,SELECT ON SEQUENCE public.security_audit_id_seq TO service_role;

-- Fixed windows, atomic even with concurrent requests. All callers reserve capacity before expensive work.
CREATE OR REPLACE FUNCTION public.dama_rate_take(p_bucket text,p_limit integer,p_window integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE n integer;
BEGIN
  IF p_limit < 1 OR p_window < 1 OR p_window > 86400 OR length(p_bucket)>160 THEN RETURN false; END IF;
  INSERT INTO public.security_rate_buckets AS b(bucket,hits,window_start) VALUES(p_bucket,1,now())
  ON CONFLICT(bucket) DO UPDATE SET
    hits=CASE WHEN b.window_start + make_interval(secs=>p_window) <= now() THEN 1 ELSE least(b.hits+1,p_limit+1) END,
    window_start=CASE WHEN b.window_start + make_interval(secs=>p_window) <= now() THEN now() ELSE b.window_start END
  RETURNING hits INTO n;
  RETURN n <= p_limit;
END $$;
REVOKE ALL ON FUNCTION public.dama_rate_take(text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.dama_rate_take(text,integer,integer) TO service_role;

-- Product and variants are a single transaction; failures roll back both.
CREATE OR REPLACE FUNCTION public.dama_save_product(p_id uuid,p_create boolean,p_ar text,p_en text,p_category text,p_pick boolean,p_image text,p_variants jsonb,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE old_variants jsonb;
BEGIN
 IF NOT p_create THEN
   PERFORM 1 FROM public.products WHERE id=p_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found'; END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('size',label,'price',price_omr) ORDER BY sort_order),'[]'::jsonb)
 INTO old_variants FROM public.product_variants WHERE product_id=p_id;
 IF p_create THEN
   INSERT INTO public.products(id,name_ar,name_en,category,is_pick,image_data)
   VALUES(p_id,p_ar,p_en,p_category,p_pick,coalesce(p_image,''));
 ELSE
   UPDATE public.products SET name_ar=p_ar,name_en=p_en,category=p_category,is_pick=coalesce(p_pick,is_pick),
     image_data=coalesce(p_image,image_data),updated_at=now() WHERE id=p_id;
   DELETE FROM public.product_variants WHERE product_id=p_id;
 END IF;
 INSERT INTO public.product_variants(id,product_id,label,price_omr,sort_order)
 SELECT gen_random_uuid(),p_id,element->>'size',(element->>'price')::numeric,idx::int-1
 FROM jsonb_array_elements(p_variants) WITH ORDINALITY AS v(element,idx);
 INSERT INTO public.security_audit(actor,action,target,status,details)
 VALUES(p_actor,CASE WHEN p_create THEN 'product_created' ELSE 'product_prices_updated' END,p_id::text,200,
 jsonb_build_object('before',old_variants,'after',p_variants));
END $$;
REVOKE ALL ON FUNCTION public.dama_save_product(uuid,boolean,text,text,text,boolean,text,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.dama_save_product(uuid,boolean,text,text,text,boolean,text,jsonb,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.dama_enable_mfa(p_id uuid,p_pending text,p_step bigint,p_hashes text[])
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF cardinality(p_hashes)<>8 THEN RETURN false; END IF;
 UPDATE public.admins SET mfa_secret=mfa_pending,mfa_pending=null,mfa_pending_until=null,mfa_last_step=p_step
 WHERE id=p_id AND mfa_secret IS NULL AND mfa_pending=p_pending AND mfa_pending_until>now();
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM public.mfa_recovery_codes WHERE admin_id=p_id;
 INSERT INTO public.mfa_recovery_codes(admin_id,code_hash) SELECT p_id,unnest(p_hashes);
 DELETE FROM public.sessions WHERE admin_id=p_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.dama_enable_mfa(uuid,text,bigint,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.dama_enable_mfa(uuid,text,bigint,text[]) TO service_role;
COMMIT;
