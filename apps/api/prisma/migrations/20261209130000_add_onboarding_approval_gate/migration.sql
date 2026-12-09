ALTER TABLE "users"
ADD COLUMN "onboarding_approved_at" TIMESTAMP(3);

-- Preserve marketplace access for legacy accounts that had already passed
-- both identity verification and at least one skill review before this gate.
UPDATE "users" AS u
SET "onboarding_approved_at" = COALESCE(u."identity_verified_at", u."updated_at")
WHERE u."identity_verification_status" = 'VERIFIED'
  AND EXISTS (
    SELECT 1
    FROM "provider_skills" AS ps
    WHERE ps."user_id" = u."id"
      AND ps."status" = 'APPROVED'
  );
