ALTER TABLE "push_devices"
ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX "push_devices_user_id_is_active_idx"
ON "push_devices"("user_id", "is_active");
