# Notification Inbox API

All routes require a Supabase access token and an active application profile.
The backend uses the authenticated profile ID as the notification recipient;
clients cannot request or update another user's notifications. Existing booking,
review, payment, and dispatch workflows write notification rows. This API reads
those rows and tracks whether the recipient has read them. It does not deliver
push notifications, email, or webhooks.

| Route | Behavior |
| --- | --- |
| `GET /notifications?limit=20&type=BOOKING&status=unread&cursor=` | Newest first, with `{ items, nextCursor }`. Use `nextCursor` for the next page. `type`, `status`, and `cursor` are optional. Valid statuses are `read` and `unread`; limit is 1–50. |
| `GET /notifications/unread-count` | Returns `{ "count": number }`. |
| `PATCH /notifications/:notificationId/read` | Returns the recipient's updated notification. A repeated call preserves the original `readAt`. Missing, expired, or foreign IDs return `404`. |
| `PATCH /notifications/read-all` | Returns `{ "updatedCount": number }`. Updates only the caller's unread notifications created before the operation began. |

Expired notifications (`expiresAt <=` the request time) are excluded from lists,
counts, and mark-read actions. A null expiry means the notification remains
visible. Marking all as read does not touch notifications created afterward.
Neither mark-read action deletes records. The response retains the existing
notification fields, including `actionUrl`, `createdAt`, and `readAt`.

The first inbox release adds a recipient and creation-time index for bounded
newest-first reads. Apply the included Prisma migration before serving it.
Delivery channels,
preferences, reminders, and retention rules remain separate work.

Customer booking notifications target `/my-bookings/:bookingId`, matching the
Customer frontend. The inbox and mark-read responses also adapt previously
stored `/bookings/:bookingId` UUID links to that destination without rewriting
notification history. Staff and Driver links are unchanged. The destination
still requires the signed-in booking owner; a link grants no record access.

December 10, 2026 verification for this correction: 635 unit tests, 163
database-free HTTP tests, lint and the production build pass. New regressions
cover legacy-link adaptation in list and mark-read responses, preserving stored
rows, recipient scoping and unchanged Staff/Driver destinations. Existing review
tests assert the corrected destinations in newly created notifications. No
database migration or notification-history update is required.
