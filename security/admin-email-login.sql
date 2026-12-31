BEGIN;

CREATE TABLE IF NOT EXISTS public.admin_email_challenges (
  admin_id uuid PRIMARY KEY REFERENCES public.admins(id) ON DELETE CASCADE,
  credential_version uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  code_hash text NOT NULL CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
);

ALTER TABLE public.admin_email_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_email_challenges FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_email_challenges TO service_role;

CREATE OR REPLACE FUNCTION public.dama_verify_admin_email(
  p_admin_id uuid,
  p_email text,
  p_token_hash text,
  p_code_hash text
)
RETURNS TABLE (admin_id uuid, credential_version uuid)
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH attempted AS (
    UPDATE public.admin_email_challenges AS challenge
       SET attempts = CASE WHEN challenge.code_hash = p_code_hash THEN 5 ELSE challenge.attempts + 1 END
     WHERE challenge.admin_id = p_admin_id
       AND challenge.token_hash = p_token_hash
       AND challenge.expires_at > now()
       AND challenge.attempts < 5
    RETURNING challenge.admin_id, challenge.credential_version,
              challenge.code_hash = p_code_hash AS verified
  )
  SELECT admin.id, admin.credential_version
    FROM attempted
    JOIN public.admins AS admin
      ON admin.id = attempted.admin_id
     AND admin.credential_version = attempted.credential_version
     AND lower(admin.username) = p_email
   WHERE attempted.verified;
$$;

REVOKE ALL ON FUNCTION public.dama_verify_admin_email(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dama_verify_admin_email(uuid,text,text,text) TO service_role;

COMMIT;
