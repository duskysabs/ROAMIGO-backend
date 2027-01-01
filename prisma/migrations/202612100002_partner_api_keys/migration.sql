CREATE TABLE public.partner_api_key (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  prefix VARCHAR(18) NOT NULL,
  secret_hash VARCHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  request_count BIGINT NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  window_count INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE public.partner_api_key ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_api_key FROM anon, authenticated;
