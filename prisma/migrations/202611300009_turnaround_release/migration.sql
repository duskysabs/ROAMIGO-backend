BEGIN;

CREATE TYPE public."TurnaroundStatus" AS ENUM ('OPEN', 'BLOCKED', 'READY', 'RELEASED');

CREATE TABLE public.turnaround (
  turnaround_id UUID PRIMARY KEY,
  assignment_id UUID NOT NULL UNIQUE REFERENCES public.booking_assignment(booking_assignment_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  vehicle_id UUID NOT NULL REFERENCES public.vehicle(vehicle_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  driver_id UUID NOT NULL REFERENCES public.driver(driver_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  status public."TurnaroundStatus" NOT NULL DEFAULT 'OPEN',
  cleaning_completed_at TIMESTAMPTZ(3),
  inspection_completed_at TIMESTAMPTZ(3),
  refueling_completed_at TIMESTAMPTZ(3),
  issue_description VARCHAR(500),
  issue_reported_at TIMESTAMPTZ(3),
  issue_resolved_at TIMESTAMPTZ(3),
  released_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT turnaround_issue_check CHECK (
    (issue_description IS NULL AND issue_reported_at IS NULL) OR
    (issue_description IS NOT NULL AND issue_reported_at IS NOT NULL)
  ),
  CONSTRAINT turnaround_release_check CHECK (
    (status = 'RELEASED' AND released_at IS NOT NULL) OR
    (status <> 'RELEASED' AND released_at IS NULL)
  )
);
CREATE INDEX turnaround_status_created_at_idx ON public.turnaround(status, created_at);

CREATE TABLE public.turnaround_event (
  turnaround_event_id UUID PRIMARY KEY,
  turnaround_id UUID NOT NULL REFERENCES public.turnaround(turnaround_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  actor_user_id UUID NOT NULL REFERENCES public.user_profile(user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  action VARCHAR(30) NOT NULL CHECK (action IN ('CREATED', 'CLEANING_COMPLETED', 'INSPECTION_COMPLETED', 'REFUELING_COMPLETED', 'ISSUE_REPORTED', 'ISSUE_RESOLVED', 'RELEASED')),
  reason VARCHAR(500),
  occurred_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX turnaround_event_turnaround_time_idx ON public.turnaround_event(turnaround_id, occurred_at);

INSERT INTO public.turnaround (
  turnaround_id, assignment_id, vehicle_id, driver_id, status, created_at, updated_at
)
SELECT md5(h.assignment_id::text || ':turnaround')::uuid,
       h.assignment_id, h.vehicle_id, h.driver_id, 'OPEN', h.updated_at, h.updated_at
FROM public.resource_hold h
WHERE h.phase = 'TURNAROUND' AND h.released_at IS NULL
ON CONFLICT (assignment_id) DO NOTHING;

CREATE FUNCTION public.immutable_turnaround_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Turnaround event records are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER turnaround_event_immutable BEFORE UPDATE OR DELETE ON public.turnaround_event
FOR EACH ROW EXECUTE FUNCTION public.immutable_turnaround_event();

-- Permit only the lifecycle service's locked, already-audited release to move
-- held resources from TURNAROUND to AVAILABLE. All ordinary direct overrides
-- remain blocked by the existing assignment/resource guard.
CREATE OR REPLACE FUNCTION public.guard_assigned_resources() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE hold_phase text;
BEGIN
  IF TG_TABLE_NAME = 'vehicle' THEN
    SELECT phase INTO hold_phase FROM public.resource_hold WHERE vehicle_id = OLD.vehicle_id AND released_at IS NULL;
    IF hold_phase IS NOT NULL THEN
      IF (NEW.assigned_driver_id, NEW.is_deleted, NEW.passenger_capacity, NEW.vehicle_type_id)
         IS NOT DISTINCT FROM (OLD.assigned_driver_id, OLD.is_deleted, OLD.passenger_capacity, OLD.vehicle_type_id)
         AND NEW.vehicle_status::text = hold_phase THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'An active resource hold requires authorized lifecycle release' USING ERRCODE = '23514';
    END IF;
    IF current_setting('roamigo.turnaround_release_vehicle', true) = OLD.vehicle_id::text
       AND OLD.vehicle_status = 'TURNAROUND' AND NEW.vehicle_status = 'AVAILABLE'
       AND (NEW.assigned_driver_id, NEW.is_deleted, NEW.passenger_capacity, NEW.vehicle_type_id)
           IS NOT DISTINCT FROM (OLD.assigned_driver_id, OLD.is_deleted, OLD.passenger_capacity, OLD.vehicle_type_id)
       AND EXISTS (
         SELECT 1 FROM public.turnaround t
         JOIN public.resource_hold h ON h.assignment_id = t.assignment_id
         WHERE t.vehicle_id = OLD.vehicle_id AND t.status = 'RELEASED' AND h.released_at IS NOT NULL
       ) THEN RETURN NEW;
    END IF;
    IF (NEW.vehicle_status, NEW.assigned_driver_id, NEW.is_deleted, NEW.passenger_capacity, NEW.vehicle_type_id)
       IS DISTINCT FROM (OLD.vehicle_status, OLD.assigned_driver_id, OLD.is_deleted, OLD.passenger_capacity, OLD.vehicle_type_id)
       AND EXISTS (SELECT 1 FROM public.booking_assignment a WHERE a.vehicle_id = OLD.vehicle_id AND a.assignment_status IN ('RESERVED', 'ASSIGNED', 'ACKNOWLEDGED')) THEN
      RAISE EXCEPTION 'An active assignment requires resource recovery before vehicle changes' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'driver' THEN
    SELECT phase INTO hold_phase FROM public.resource_hold WHERE driver_id = OLD.driver_id AND released_at IS NULL;
    IF hold_phase IS NOT NULL THEN
      IF (NEW.license_expiry, NEW.staff_id) IS NOT DISTINCT FROM (OLD.license_expiry, OLD.staff_id)
         AND NEW.driver_status::text = hold_phase THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'An active resource hold requires authorized lifecycle release' USING ERRCODE = '23514';
    END IF;
    IF current_setting('roamigo.turnaround_release_driver', true) = OLD.driver_id::text
       AND OLD.driver_status = 'TURNAROUND' AND NEW.driver_status = 'AVAILABLE'
       AND (NEW.license_expiry, NEW.staff_id) IS NOT DISTINCT FROM (OLD.license_expiry, OLD.staff_id)
       AND EXISTS (
         SELECT 1 FROM public.turnaround t
         JOIN public.resource_hold h ON h.assignment_id = t.assignment_id
         WHERE t.driver_id = OLD.driver_id AND t.status = 'RELEASED' AND h.released_at IS NOT NULL
       ) THEN RETURN NEW;
    END IF;
    IF (NEW.driver_status, NEW.license_expiry, NEW.staff_id) IS DISTINCT FROM (OLD.driver_status, OLD.license_expiry, OLD.staff_id)
       AND EXISTS (SELECT 1 FROM public.booking_assignment a WHERE a.driver_id = OLD.driver_id AND a.assignment_status IN ('RESERVED', 'ASSIGNED', 'ACKNOWLEDGED')) THEN
      RAISE EXCEPTION 'An active assignment requires resource recovery before driver changes' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'staff' THEN
    IF NEW.employment_status IS DISTINCT FROM OLD.employment_status AND (
       EXISTS (SELECT 1 FROM public.driver d JOIN public.booking_assignment a ON a.driver_id = d.driver_id WHERE d.staff_id = OLD.staff_id AND a.assignment_status IN ('RESERVED', 'ASSIGNED', 'ACKNOWLEDGED')) OR
       EXISTS (SELECT 1 FROM public.driver d JOIN public.resource_hold h ON h.driver_id = d.driver_id WHERE d.staff_id = OLD.staff_id AND h.released_at IS NULL)) THEN
      RAISE EXCEPTION 'Active work requires recovery before employment changes' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'user_profile' THEN
    IF (NEW.account_status, NEW.role) IS DISTINCT FROM (OLD.account_status, OLD.role) AND (
       EXISTS (SELECT 1 FROM public.staff s JOIN public.driver d ON d.staff_id = s.staff_id JOIN public.booking_assignment a ON a.driver_id = d.driver_id WHERE s.user_id = OLD.user_id AND a.assignment_status IN ('RESERVED', 'ASSIGNED', 'ACKNOWLEDGED')) OR
       EXISTS (SELECT 1 FROM public.staff s JOIN public.driver d ON d.staff_id = s.staff_id JOIN public.resource_hold h ON h.driver_id = d.driver_id WHERE s.user_id = OLD.user_id AND h.released_at IS NULL)) THEN
      RAISE EXCEPTION 'Active work requires recovery before account changes' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE public.turnaround ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.turnaround_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.turnaround, public.turnaround_event FROM PUBLIC, anon, authenticated;

COMMIT;
