ALTER TABLE public.payment_audit ADD COLUMN actor_source varchar(10) NOT NULL DEFAULT 'USER';
ALTER TABLE public.payment_audit ALTER COLUMN actor_user_id DROP NOT NULL;
ALTER TABLE public.payment_audit ALTER COLUMN actor_role DROP NOT NULL;
ALTER TABLE public.payment_audit ADD CONSTRAINT payment_audit_actor_source_check
  CHECK ((actor_source = 'USER' AND actor_user_id IS NOT NULL AND actor_role IS NOT NULL)
    OR (actor_source = 'SYSTEM' AND actor_user_id IS NULL AND actor_role IS NULL));

ALTER TABLE public.paymongo_webhook_event ADD CONSTRAINT paymongo_webhook_event_session_fkey
  FOREIGN KEY (session_id) REFERENCES public.paymongo_checkout(session_id) ON DELETE RESTRICT;
CREATE FUNCTION public.preserve_paymongo_webhook_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'PayMongo webhook evidence is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER paymongo_webhook_event_immutable BEFORE UPDATE OR DELETE ON public.paymongo_webhook_event
  FOR EACH ROW EXECUTE FUNCTION public.preserve_paymongo_webhook_event();
CREATE TRIGGER paymongo_webhook_event_no_truncate BEFORE TRUNCATE ON public.paymongo_webhook_event
  FOR EACH STATEMENT EXECUTE FUNCTION public.preserve_paymongo_webhook_event();
REVOKE ALL ON public.paymongo_checkout, public.paymongo_webhook_event FROM PUBLIC;
