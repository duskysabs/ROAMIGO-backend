CREATE INDEX "notification_recipient_created_id_idx"
ON "public"."notification"("recipient_user_id", "created_at" DESC, "notification_id" DESC);
