ALTER TABLE public.payment_policy ADD COLUMN automatic_cancellation_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.booking_cancellation
  ADD COLUMN actor_source varchar(10) NOT NULL DEFAULT 'USER',
  ALTER COLUMN requested_by_user_id DROP NOT NULL;
ALTER TABLE public.booking_cancellation ADD CONSTRAINT booking_cancellation_actor_check CHECK (
  (actor_source = 'USER' AND requested_by_user_id IS NOT NULL) OR
  (actor_source = 'SYSTEM' AND requested_by_user_id IS NULL AND cancellation_category = 'PAYMENT_DEADLINE')
);
