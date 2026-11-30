ALTER TABLE public.outsourced_details ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);
ALTER TABLE public.outsourced_details ADD COLUMN customer_terms varchar(2000) NOT NULL DEFAULT '';
CREATE TABLE public.booking_review_event (
  booking_review_event_id uuid PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES public.booking(booking_id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES public.user_profile(user_id) ON DELETE RESTRICT,
  action varchar(30) NOT NULL CHECK (action IN ('OFFER_RECORDED', 'LEGACY_OFFER_CAPTURED', 'CUSTOMER_APPROVED', 'CUSTOMER_REJECTED', 'STAFF_REJECTED')),
  offer_version integer CHECK (offer_version > 0),
  snapshot jsonb,
  next_state public."BookingStatus",
  occurred_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX booking_review_event_booking_id_occurred_at_idx ON public.booking_review_event(booking_id, occurred_at);
CREATE UNIQUE INDEX booking_review_event_one_customer_decision ON public.booking_review_event(booking_id)
  WHERE action IN ('CUSTOMER_APPROVED', 'CUSTOMER_REJECTED');
CREATE UNIQUE INDEX booking_review_event_one_offer_version ON public.booking_review_event(booking_id, offer_version)
  WHERE action IN ('OFFER_RECORDED', 'LEGACY_OFFER_CAPTURED');

-- Capture only the currently stored offer. This does not reconstruct earlier
-- revisions or claim that a legacy Customer consented to this snapshot.
INSERT INTO public.booking_review_event(booking_review_event_id, booking_id, actor_user_id, action, offer_version, snapshot)
SELECT gen_random_uuid(), d.booking_id, s.user_id, 'LEGACY_OFFER_CAPTURED', 1,
  jsonb_build_object('vehicleModel', d.vehicle_model, 'plateNumber', d.plate_number,
    'vehicleProvider', d.vehicle_provider, 'driverName', d.driver_name, 'driverContact', d.driver_contact,
    'agreedCost', d.agreed_cost::text, 'customerQuotedPrice', b.final_quoted_price::text,
    'customerTerms', '', 'recordedAt', d.recorded_at)
FROM public.outsourced_details d JOIN public.staff s ON s.staff_id = d.recorded_by_staff_id
JOIN public.booking b ON b.booking_id = d.booking_id;

CREATE FUNCTION public.preserve_booking_review_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Booking Review history is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER booking_review_event_immutable BEFORE UPDATE OR DELETE ON public.booking_review_event
  FOR EACH ROW EXECUTE FUNCTION public.preserve_booking_review_event();
CREATE TRIGGER booking_review_event_no_truncate BEFORE TRUNCATE ON public.booking_review_event
  FOR EACH STATEMENT EXECUTE FUNCTION public.preserve_booking_review_event();
ALTER TABLE public.booking_review_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_review_event FROM PUBLIC, anon, authenticated;
