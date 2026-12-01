# Fleet turnaround and release

Trip completion creates an `OPEN` turnaround and keeps its Driver and vehicle
under the existing operational hold. Resources do not become available merely
because a trip is complete.

The assigned Driver completes three fixed presentation-scope checks:

- cleaning;
- inspection; and
- refueling.

The turnaround becomes `READY` only when all checks are recorded and no issue
is unresolved. A Driver may report an issue at any time, moving the turnaround
to `BLOCKED`. Active non-Driver Staff or Administrators may resolve an inspected
issue with a reason. Issue resolution does not bypass missing checklist items.

Only active non-Driver Staff or Administrators may release a `READY`
turnaround. Release rechecks the active hold, designated pair, resource states,
and scheduled/in-progress maintenance in one locked transaction. It then closes
the hold and returns both resources to `AVAILABLE`. Repeated release returns the
existing result without another event.

## Endpoints

| Method | Route | Access |
| --- | --- | --- |
| GET | `/driver/turnarounds/current` | Assigned Driver |
| POST | `/driver/turnarounds/:id/items/:item/complete` | Assigned Driver |
| POST | `/driver/turnarounds/:id/report-issue` | Assigned Driver |
| GET | `/staff/turnarounds` | Active non-Driver Staff/Admin |
| POST | `/staff/turnarounds/:id/resolve-issue` | Active non-Driver Staff/Admin |
| POST | `/staff/turnarounds/:id/release` | Active non-Driver Staff/Admin |

`item` is one of `CLEANING`, `INSPECTION`, or `REFUELING`. Issue resolution and
release require a bounded reason. Checklist and event evidence is retained;
turnaround events are database-immutable.

This completes the normal trip-to-readiness presentation path. Configurable
checklist definitions and the complete vehicle-maintenance lifecycle remain
separate follow-up scope.
