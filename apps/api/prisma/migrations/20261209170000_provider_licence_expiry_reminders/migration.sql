CREATE TABLE "provider_licence_reminders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "provider_skill_id" UUID NOT NULL,
    "qualification_key" VARCHAR(255) NOT NULL,
    "expiry_date" DATE NOT NULL,
    "days_before_expiry" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "provider_licence_reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "provider_licence_reminders_days_before_expiry_check" CHECK ("days_before_expiry" IN (-1, 0, 1, 7, 30)),
    CONSTRAINT "provider_licence_reminders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "provider_licence_reminders_provider_skill_id_fkey" FOREIGN KEY ("provider_skill_id") REFERENCES "provider_skills"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "provider_licence_reminders_skill_document_expiry_threshold_key"
  ON "provider_licence_reminders"("provider_skill_id", "qualification_key", "expiry_date", "days_before_expiry");
CREATE INDEX "provider_licence_reminders_user_id_created_at_idx"
  ON "provider_licence_reminders"("user_id", "created_at");