ALTER TABLE "media_assets" ADD COLUMN "service_request_id" UUID;

CREATE INDEX "media_assets_service_request_id_idx"
ON "media_assets"("service_request_id");

ALTER TABLE "media_assets"
ADD CONSTRAINT "media_assets_service_request_id_fkey"
FOREIGN KEY ("service_request_id") REFERENCES "service_requests"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
