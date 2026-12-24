CREATE TABLE "provider_bank_accounts" (
"id" UUID NOT NULL DEFAULT gen_random_uuid(), "provider_id" UUID NOT NULL, "bank_code" VARCHAR(32) NOT NULL,
"bank_name" VARCHAR(120) NOT NULL, "account_name" VARCHAR(160) NOT NULL, "account_last_four" VARCHAR(4) NOT NULL,
"account_fingerprint" VARCHAR(64) NOT NULL, "encrypted_recipient" TEXT NOT NULL, "recipient_iv" VARCHAR(32) NOT NULL,
"recipient_auth_tag" VARCHAR(32) NOT NULL, "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
CONSTRAINT "provider_bank_accounts_pkey" PRIMARY KEY ("id"));
CREATE TABLE "provider_wallet_withdrawals" (
"id" UUID NOT NULL DEFAULT gen_random_uuid(), "wallet_id" UUID NOT NULL, "provider_id" UUID NOT NULL, "bank_account_id" UUID NOT NULL,
"reference" VARCHAR(100) NOT NULL, "idempotency_key" VARCHAR(180) NOT NULL, "amount" DECIMAL(12,2) NOT NULL,
"currency" VARCHAR(3) NOT NULL DEFAULT 'ZAR', "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING', "transfer_code" VARCHAR(100),
"failure_reason" VARCHAR(1000), "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
"completed_at" TIMESTAMP(3), "failed_at" TIMESTAMP(3), CONSTRAINT "provider_wallet_withdrawals_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "provider_bank_accounts_provider_id_account_fingerprint_key" ON "provider_bank_accounts"("provider_id","account_fingerprint");
CREATE INDEX "provider_bank_accounts_provider_id_status_created_at_idx" ON "provider_bank_accounts"("provider_id","status","created_at");
CREATE UNIQUE INDEX "provider_wallet_withdrawals_reference_key" ON "provider_wallet_withdrawals"("reference");
CREATE UNIQUE INDEX "provider_wallet_withdrawals_idempotency_key_key" ON "provider_wallet_withdrawals"("idempotency_key");
CREATE INDEX "provider_wallet_withdrawals_provider_id_created_at_idx" ON "provider_wallet_withdrawals"("provider_id","created_at");
CREATE INDEX "provider_wallet_withdrawals_status_updated_at_idx" ON "provider_wallet_withdrawals"("status","updated_at");
ALTER TABLE "provider_bank_accounts" ADD CONSTRAINT "provider_bank_accounts_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "provider_wallet_withdrawals" ADD CONSTRAINT "provider_wallet_withdrawals_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "provider_wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "provider_wallet_withdrawals" ADD CONSTRAINT "provider_wallet_withdrawals_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "provider_wallet_withdrawals" ADD CONSTRAINT "provider_wallet_withdrawals_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "provider_bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
