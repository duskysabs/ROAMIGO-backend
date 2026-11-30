CREATE TABLE public.payment_policy (
  payment_policy_id uuid PRIMARY KEY,
  days_before integer NOT NULL CHECK (days_before BETWEEN 0 AND 30),
  cutoff_minute integer NOT NULL CHECK (cutoff_minute BETWEEN 0 AND 1439),
  late_booking_mode varchar(10) NOT NULL CHECK (late_booking_mode IN ('REJECT', 'GRACE')),
  grace_minutes integer NOT NULL CHECK ((late_booking_mode = 'REJECT' AND grace_minutes = 0) OR (late_booking_mode = 'GRACE' AND grace_minutes BETWEEN 1 AND 10080)),
  is_active boolean NOT NULL DEFAULT false,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by_admin_id uuid NOT NULL REFERENCES public.user_profile(user_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX payment_policy_one_active ON public.payment_policy(is_active) WHERE is_active;
ALTER TABLE public.payment_policy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_policy FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.preserve_payment_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Payment policy history is immutable'; END IF;
  IF (to_jsonb(NEW) - 'is_active') IS DISTINCT FROM (to_jsonb(OLD) - 'is_active') THEN
    RAISE EXCEPTION 'Payment policy settings are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER payment_policy_immutable BEFORE UPDATE OR DELETE ON public.payment_policy
  FOR EACH ROW EXECUTE FUNCTION public.preserve_payment_policy();
ALTER TABLE public.master_data_audit DROP CONSTRAINT master_data_audit_record_type_check;
ALTER TABLE public.master_data_audit ADD CONSTRAINT master_data_audit_record_type_check
  CHECK (record_type IN ('TOUR_PACKAGE', 'VEHICLE_TYPE', 'PRICING_CONFIGURATION', 'PAYMENT_POLICY'));
ALTER TABLE public.booking ADD COLUMN payment_due_at timestamptz(3), ADD COLUMN payment_policy_snapshot jsonb;
ALTER TABLE public.booking ADD CONSTRAINT booking_payment_policy_pair CHECK ((payment_due_at IS NULL) = (payment_policy_snapshot IS NULL));
CREATE FUNCTION public.preserve_booking_payment_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payment_due_at IS DISTINCT FROM OLD.payment_due_at OR NEW.payment_policy_snapshot IS DISTINCT FROM OLD.payment_policy_snapshot THEN
    RAISE EXCEPTION 'Booking payment policy snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER booking_payment_policy_immutable BEFORE UPDATE ON public.booking
  FOR EACH ROW EXECUTE FUNCTION public.preserve_booking_payment_policy();
