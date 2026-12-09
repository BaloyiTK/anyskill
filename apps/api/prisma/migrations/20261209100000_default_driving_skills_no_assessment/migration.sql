-- Driving services do not use the job-assessment stage. Keep this scoped
-- to Provider skill configuration; historical offers and engagements retain
-- the assessment snapshot they were created with.
UPDATE provider_skills
SET assessment_required = FALSE,
    assessment_fee = 0,
    updated_at = NOW()
WHERE LOWER(BTRIM(category)) IN ('driving', 'e-hailing', 'ride-hailing');
