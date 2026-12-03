-- A null cutoff preserves departure's Manila clock time. Existing fixed cutoffs remain unchanged.
ALTER TABLE public.payment_policy ALTER COLUMN cutoff_minute DROP NOT NULL;
ALTER TABLE public.payment_policy DROP CONSTRAINT payment_policy_late_booking_mode_check;
ALTER TABLE public.payment_policy DROP CONSTRAINT payment_policy_check;
ALTER TABLE public.payment_policy ADD CONSTRAINT payment_policy_late_booking_mode_check
  CHECK (late_booking_mode IN ('REJECT', 'GRACE', 'REVIEW'));
ALTER TABLE public.payment_policy ADD CONSTRAINT payment_policy_grace_minutes_check
  CHECK ((late_booking_mode IN ('REJECT', 'REVIEW') AND grace_minutes = 0)
    OR (late_booking_mode = 'GRACE' AND grace_minutes BETWEEN 1 AND 10080));
ALTER TABLE public.payment_policy ADD CONSTRAINT payment_policy_relative_days_check
  CHECK (cutoff_minute IS NOT NULL OR days_before BETWEEN 1 AND 30);
