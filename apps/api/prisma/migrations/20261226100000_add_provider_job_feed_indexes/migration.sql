-- Index provider job feeds by their requested sort order and scope.
CREATE INDEX "job_engagements_provider_id_updated_at_idx"
  ON "job_engagements"("provider_id", "updated_at");

CREATE INDEX "job_engagements_provider_id_created_at_id_idx"
  ON "job_engagements"("provider_id", "created_at", "id");

-- These relations are loaded in engagement scope and sorted newest-first.
CREATE INDEX "job_cost_adjustments_engagement_id_created_at_idx"
  ON "job_cost_adjustments"("engagement_id", "created_at");

CREATE INDEX "job_disputes_engagement_id_created_at_idx"
  ON "job_disputes"("engagement_id", "created_at");
