-- Paystack Test Mode payment records. Existing PayFast records and tables remain intact.
CREATE TABLE "paystack_checkouts" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "engagement_id" UUID NOT NULL,
  "reference" VARCHAR(100) NOT NULL,
  "authorization_url" TEXT NOT NULL,
  "mode" VARCHAR(20) NOT NULL DEFAULT 'TEST',
  "amount" DECIMAL(10,2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'ZAR',
  "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  "save_card" BOOLEAN NOT NULL DEFAULT false,
  "external_payment_id" VARCHAR(100),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMP(3),
  "failed_at" TIMESTAMP(3),
  "failure_reason" VARCHAR(1000),
  CONSTRAINT "paystack_checkouts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "paystack_checkouts_reference_key" ON "paystack_checkouts"("reference");
CREATE INDEX "paystack_checkouts_user_id_status_created_at_idx" ON "paystack_checkouts"("user_id","status","created_at");
CREATE INDEX "paystack_checkouts_engagement_id_status_created_at_idx" ON "paystack_checkouts"("engagement_id","status","created_at");
ALTER TABLE "paystack_checkouts" ADD CONSTRAINT "paystack_checkouts_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "paystack_checkouts" ADD CONSTRAINT "paystack_checkouts_engagement_id_fkey"
  FOREIGN KEY ("engagement_id") REFERENCES "job_engagements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "paystack_card_setups" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "reference" VARCHAR(100) NOT NULL,
  "authorization_url" TEXT,
  "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  "consent_at" TIMESTAMP(3) NOT NULL,
  "consent_version" VARCHAR(40) NOT NULL DEFAULT 'ANY_SKILL_CARD_ON_FILE_V2',
  "external_payment_id" VARCHAR(100),
  "refund_reference" VARCHAR(100),
  "refund_status" VARCHAR(30),
  "refund_processed_at" TIMESTAMP(3),
  "card_brand" VARCHAR(40),
  "last_four" VARCHAR(4),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMP(3),
  "failed_at" TIMESTAMP(3),
  "failure_reason" VARCHAR(1000),
  CONSTRAINT "paystack_card_setups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "paystack_card_setups_reference_key" ON "paystack_card_setups"("reference");
CREATE UNIQUE INDEX "paystack_card_setups_refund_reference_key" ON "paystack_card_setups"("refund_reference");
CREATE INDEX "paystack_card_setups_user_id_status_created_at_idx" ON "paystack_card_setups"("user_id","status","created_at");
ALTER TABLE "paystack_card_setups" ADD CONSTRAINT "paystack_card_setups_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "saved_payment_methods" ADD COLUMN "customer_email" VARCHAR(320);
ALTER TABLE "saved_payment_methods" ALTER COLUMN "provider" SET DEFAULT 'PAYSTACK';
