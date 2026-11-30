CREATE TABLE public.booking_command_attempt (
  booking_command_attempt_id uuid PRIMARY KEY,
  actor_user_id uuid NOT NULL,
  command varchar(40) NOT NULL,
  subject_type varchar(20) NOT NULL CHECK (subject_type IN ('BOOKING', 'QUOTE', 'PAYMENT', 'ASSIGNMENT', 'NONE')),
  requested_reference uuid,
  outcome varchar(10) NOT NULL CHECK (outcome IN ('REJECTED', 'ERROR')),
  reason_code varchar(40) NOT NULL,
  http_status integer NOT NULL CHECK (http_status BETWEEN 400 AND 599),
  previous_state public."BookingStatus",
  next_state public."BookingStatus",
  occurred_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT booking_command_attempt_state_pair CHECK ((previous_state IS NULL) = (next_state IS NULL)),
  CONSTRAINT booking_command_attempt_outcome CHECK ((outcome = 'REJECTED') = (http_status < 500))
);
CREATE INDEX booking_command_attempt_actor_user_id_occurred_at_idx ON public.booking_command_attempt(actor_user_id, occurred_at);
CREATE INDEX booking_command_attempt_subject_reference_time_idx ON public.booking_command_attempt(subject_type, requested_reference, occurred_at);
CREATE FUNCTION public.preserve_booking_command_attempt() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Booking command attempt audit is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER booking_command_attempt_immutable BEFORE UPDATE OR DELETE ON public.booking_command_attempt
  FOR EACH ROW EXECUTE FUNCTION public.preserve_booking_command_attempt();
CREATE TRIGGER booking_command_attempt_no_truncate BEFORE TRUNCATE ON public.booking_command_attempt
  FOR EACH STATEMENT EXECUTE FUNCTION public.preserve_booking_command_attempt();
ALTER TABLE public.booking_command_attempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_command_attempt FROM PUBLIC, anon, authenticated;
