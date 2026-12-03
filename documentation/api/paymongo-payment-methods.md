# Verified PayMongo payment methods

Issue #116. Settlement and operator reconciliation use the paid payment's
`attributes.source.type` from the independently retrieved checkout session.
Checkout `payment_method_types` describes enabled choices and is never proof
of the method used.

| Verified source | Stored payment method | Audit source |
| --- | --- | --- |
| `card` | `CARD` | `card` |
| `gcash` | `E_WALLET` | `gcash` |
| `paymaya` | `E_WALLET` | `paymaya` |
| Missing, malformed or unrecognized | Unchanged, normally `OTHER` | No method claim |

A SYSTEM `METHOD_VERIFIED` audit retains the exact recognized source. Existing
Operations payment details expose this audit alongside the payment category and
channel. Billing data, card numbers and raw provider responses are not retained.

Apply migration `202612030001_verified_payment_method` before starting this
revision. It extends the immutable audit action allowlist without changing
historical records or adding a payment method column.

The existing [reconciliation command](paymongo-reconciliation.md) can enrich a
previously paid `OTHER` record after PayMongo confirms the same session, PHP
amount and quote. This updates only its method and audit evidence. It preserves
the amount, paid date, payment status and booking state, and does not create an
assignment or charge. Replays retain one method audit. Conflicting recorded
categories or recognized wallet evidence return a conflict for investigation.

There is no automatic historical backfill. Inaccessible provider sessions and
unknown source types remain unclassified. Refund methods remain separate from
the original payment method.

Provider contract: [PayMongo Checkout Session resource](https://docs.paymongo.com/reference/checkout-session-resource).

## Verification

Focused provider and service tests cover category mapping, exact wallet audit
evidence, unknown sources, replay and conflicts. The disposable PostgreSQL case
checks migration compatibility, concurrent historical enrichment, immutable
method evidence and absence of a second allocation. Provider responses in these
tests are synthetic; they do not prove historical hosted records were updated.

Verified December 3, 2026: 41 focused unit tests, 18 payment HTTP tests, lint
and build passed. A fresh disposable PostgreSQL database applied all 20
migrations and passed 32 integration tests. The existing pg concurrent-query
deprecation warning remains nonfatal. No hosted migration, real provider call
or historical hosted backfill was performed for this change.
