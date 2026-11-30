ALTER TABLE "push_devices"
ADD COLUMN "installation_id" UUID;

CREATE UNIQUE INDEX "push_devices_user_id_installation_id_key"
ON "push_devices"("user_id", "installation_id");
