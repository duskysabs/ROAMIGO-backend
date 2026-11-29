# Face-to-face browser rehearsal

Verified on November 29, 2026 using the local frontend on port 3002 and local backend on port 3001, connected to the approved non-production database and authentication project.

A separate synthetic active Staff account signed in successfully. Customer search returned the existing synthetic Integration Customer. Credentials remain outside Git.

| Scenario | Observed result |
| --- | --- |
| Tour Package | DEMO Booking Flow Package quoted PHP 3,700.00 and submitted successfully. |
| Custom Trip | Mactan Airport to Ayala Center Cebu resolved through the location provider, returned 14.06 km and 24 minutes, quoted PHP 1,200.00 and submitted successfully. |
| Confirmation | Submission was disabled before the explicit review checkbox was checked in both flows. |
| Accounting handoff | The package success link opened the live Accounting payment review page. |
| Persistence | Both bookings and consumed quotes have FACE_TO_FACE channel, recorded operator identity and reason, and AWAITING_PAYMENT status. Each idempotency key has exactly one booking. |
| Separation of responsibilities | Database inspection found zero payment records and zero booking assignments for both submissions. |

Synthetic references:

- Tour Package: `bf00d11d-9484-41af-b3b1-777506309fcb`.
- Custom Trip: `21a8278c-3a80-46d1-b9f5-4d5fb7755b60`.

The records remain in the non-production project, awaiting payment. No funds were transferred or payment receipts recorded.

## Lost-response recovery

A temporary local proxy between the frontend server and backend dropped the first successful Tour Package submission response after the backend returned HTTP 201. The frontend displayed an uncertain-result warning and disabled editing. Retrying through the same submit button recovered booking `47e51403-2ae8-451b-9bfb-2915856fb13e`.

The original and retry request bodies had the same SHA256:
`3a493aecacbe8c6e04eff1a7e036eaf0d5992774f43615ba8e10c354c37a9545`.
Both backend responses returned HTTP 201 and the same booking ID. A read-only
database inspection found exactly one booking for that Customer/idempotency
key, with FACE_TO_FACE provenance, recorded operator details, AWAITING_PAYMENT,
zero payments and zero assignments. No application fault-injection code was added.

Response-loss recovery was exercised for Tour Package. Custom Trip successful
submission was exercised separately; its lost-response UI path was not repeated.
This rehearsal did not approve payment or test assignment. The Accounting link
currently requires manually carrying the displayed reference into the receipt form.

No automated checks were run during this browser rehearsal. Earlier test, lint and build results were supplied by the user.
