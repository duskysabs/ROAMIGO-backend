CREATE TABLE public.booking_advance_policy (
    booking_advance_policy_id UUID PRIMARY KEY,
    minimum_advance_days INTEGER NOT NULL DEFAULT 3,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT booking_advance_policy_singleton CHECK (
        booking_advance_policy_id = '00000000-0000-4000-8000-000000000115'::uuid
    ),
    CONSTRAINT booking_advance_days_range CHECK (minimum_advance_days BETWEEN 1 AND 3650),
    CONSTRAINT booking_advance_version_positive CHECK (version > 0)
);

INSERT INTO public.booking_advance_policy (booking_advance_policy_id)
VALUES ('00000000-0000-4000-8000-000000000115');

ALTER TABLE public.booking_advance_policy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_advance_policy FROM PUBLIC, anon, authenticated;
