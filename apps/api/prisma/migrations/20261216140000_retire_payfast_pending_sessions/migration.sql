-- Retire unfinished PayFast sessions without touching completed historical payments.
UPDATE "payfast_checkouts"
SET "status" = 'FAILED',
    "failed_at" = CURRENT_TIMESTAMP,
    "failure_reason" = COALESCE("failure_reason", 'PayFast integration retired in favour of Paystack Test Mode.')
WHERE "status" = 'PENDING';

UPDATE "job_engagements"
SET "payment_status" = 'UNPAID'
WHERE "payment_status" = 'PAYFAST_PENDING';

-- PayFast tokens cannot be charged through Paystack. Preserve the rows for audit,
-- but revoke their active/default status so they cannot be offered for payment.
UPDATE "saved_payment_methods"
SET "status" = 'REVOKED',
    "is_default" = false,
    "updated_at" = CURRENT_TIMESTAMP
WHERE "provider" = 'PAYFAST'
  AND "status" = 'ACTIVE';
