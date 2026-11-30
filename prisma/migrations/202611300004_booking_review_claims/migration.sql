CREATE TABLE public.booking_review_claim (
  booking_id uuid PRIMARY KEY REFERENCES public.booking(booking_id) ON DELETE RESTRICT,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  claimed_by_user_id uuid REFERENCES public.user_profile(user_id) ON DELETE RESTRICT,
  claimed_at timestamptz(3),
  updated_at timestamptz(3) NOT NULL,
  CONSTRAINT booking_review_claim_owner_time CHECK ((claimed_by_user_id IS NULL) = (claimed_at IS NULL))
);
CREATE INDEX booking_review_claim_claimed_by_user_id_idx ON public.booking_review_claim(claimed_by_user_id);
ALTER TABLE public.booking_review_claim ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_review_claim FROM PUBLIC, anon, authenticated;

ALTER TABLE public.booking_review_event DROP CONSTRAINT booking_review_event_action_check;
ALTER TABLE public.booking_review_event ADD CONSTRAINT booking_review_event_action_check
  CHECK (action IN ('OFFER_RECORDED', 'LEGACY_OFFER_CAPTURED', 'CUSTOMER_APPROVED',
    'CUSTOMER_REJECTED', 'STAFF_REJECTED', 'REVIEW_CLAIMED', 'REVIEW_RELEASED', 'REVIEW_TAKEN_OVER'));
