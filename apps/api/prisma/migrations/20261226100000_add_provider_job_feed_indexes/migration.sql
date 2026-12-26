-- Index provider job feeds by their requested sort order and scope.
CREATE INDEX "job_engagements_provider_id_updated_at_idx"
  ON "job_engagements"("provider_id", "updated_at");

CREATE INDEX "job_engagements_provider_id_created_at_id_idx"
  ON "job_engagements"("provider_id", "created_at", "id");
