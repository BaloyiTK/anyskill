CREATE TABLE "provider_wallets" (
  "id" UUID NOT NULL,
  "provider_id" UUID NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'ZAR',
  "available_balance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "pending_balance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "provider_wallets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "provider_wallets_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "provider_wallets_provider_id_key" ON "provider_wallets"("provider_id");

CREATE TABLE "provider_wallet_transactions" (
  "id" UUID NOT NULL,
  "wallet_id" UUID NOT NULL,
  "engagement_id" UUID,
  "type" VARCHAR(40) NOT NULL,
  "status" VARCHAR(30) NOT NULL DEFAULT 'COMPLETED',
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'ZAR',
  "balance_after" DECIMAL(12,2) NOT NULL,
  "description" VARCHAR(255) NOT NULL,
  "idempotency_key" VARCHAR(180) NOT NULL,
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "provider_wallet_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "provider_wallet_transactions_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "provider_wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "provider_wallet_transactions_engagement_id_fkey" FOREIGN KEY ("engagement_id") REFERENCES "job_engagements"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "provider_wallet_transactions_idempotency_key_key" ON "provider_wallet_transactions"("idempotency_key");
CREATE INDEX "provider_wallet_transactions_wallet_id_created_at_idx" ON "provider_wallet_transactions"("wallet_id", "created_at");
CREATE INDEX "provider_wallet_transactions_engagement_id_idx" ON "provider_wallet_transactions"("engagement_id");

-- Reconcile existing confirmed customer payments: the provider share is a wallet
-- credit, not a direct external payout. Only confirmed PAYSTACK_PAID jobs qualify.
WITH eligible AS (
  SELECT jft."id" AS transaction_id, jft."engagement_id", je."provider_id",
         jft."amount", jft."currency", jft."created_at"
  FROM "job_financial_transactions" jft
  JOIN "job_engagements" je ON je."id" = jft."engagement_id"
  WHERE jft."transaction_type" = 'PROVIDER_PAYOUT'
    AND jft."status" = 'PENDING'
    AND je."payment_status" = 'PAYSTACK_PAID'
    AND je."provider_id" IS NOT NULL
), provider_totals AS (
  SELECT "provider_id", SUM("amount") AS total
  FROM eligible GROUP BY "provider_id"
)
INSERT INTO "provider_wallets" ("id", "provider_id", "currency", "available_balance", "pending_balance", "created_at", "updated_at")
SELECT gen_random_uuid(), "provider_id", 'ZAR', total, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM provider_totals
ON CONFLICT ("provider_id") DO UPDATE
SET "available_balance" = "provider_wallets"."available_balance" + EXCLUDED."available_balance",
    "updated_at" = CURRENT_TIMESTAMP;

WITH eligible AS (
  SELECT jft."engagement_id", je."provider_id", jft."amount", jft."currency", jft."created_at",
         SUM(jft."amount") OVER (PARTITION BY je."provider_id" ORDER BY jft."created_at", jft."engagement_id") AS balance_after
  FROM "job_financial_transactions" jft
  JOIN "job_engagements" je ON je."id" = jft."engagement_id"
  WHERE jft."transaction_type" = 'PROVIDER_PAYOUT'
    AND jft."status" = 'PENDING'
    AND je."payment_status" = 'PAYSTACK_PAID'
    AND je."provider_id" IS NOT NULL
)
INSERT INTO "provider_wallet_transactions"
  ("id", "wallet_id", "engagement_id", "type", "status", "amount", "currency", "balance_after", "description", "idempotency_key", "created_at")
SELECT gen_random_uuid(), w."id", e."engagement_id", 'JOB_EARNING', 'COMPLETED', e."amount", e."currency",
       e.balance_after, 'Earnings from completed service', 'job-earning:' || e."engagement_id"::text, e."created_at"
FROM eligible e
JOIN "provider_wallets" w ON w."provider_id" = e."provider_id"
ON CONFLICT ("idempotency_key") DO NOTHING;

UPDATE "job_financial_transactions" jft
SET "mode" = 'WALLET', "status" = 'COMPLETED', "external_provider" = 'ANYSKILL_WALLET',
    "external_reference" = 'job-earning:' || jft."engagement_id"::text,
    "completed_at" = COALESCE(jft."completed_at", CURRENT_TIMESTAMP),
    "failed_at" = NULL, "failure_reason" = NULL, "updated_at" = CURRENT_TIMESTAMP
FROM "job_engagements" je
WHERE jft."engagement_id" = je."id"
  AND jft."transaction_type" = 'PROVIDER_PAYOUT'
  AND jft."status" = 'PENDING'
  AND je."payment_status" = 'PAYSTACK_PAID'
  AND je."provider_id" IS NOT NULL;

UPDATE "job_engagements" je
SET "provider_payout_status" = 'WALLET_CREDITED', "provider_payout_simulated_at" = NULL, "updated_at" = CURRENT_TIMESTAMP
WHERE je."payment_status" = 'PAYSTACK_PAID'
  AND je."provider_id" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "provider_wallet_transactions" wt WHERE wt."engagement_id" = je."id" AND wt."type" = 'JOB_EARNING');
