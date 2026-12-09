ALTER TABLE "provider_skills"
  ADD COLUMN "per_kilometre_rate" DECIMAL(10,2);

ALTER TABLE "provider_responses"
  ADD COLUMN "per_kilometre_rate_at_offer" DECIMAL(10,2);

ALTER TABLE "service_requests"
  ADD COLUMN "pickup_location" VARCHAR(500),
  ADD COLUMN "pickup_latitude" DOUBLE PRECISION,
  ADD COLUMN "pickup_longitude" DOUBLE PRECISION,
  ADD COLUMN "destination_location" VARCHAR(500),
  ADD COLUMN "destination_latitude" DOUBLE PRECISION,
  ADD COLUMN "destination_longitude" DOUBLE PRECISION,
  ADD COLUMN "trip_distance_km" DECIMAL(10,2);

ALTER TABLE "job_engagements"
  ADD COLUMN "per_kilometre_rate" DECIMAL(10,2),
  ADD COLUMN "trip_distance_km" DECIMAL(10,2);
