-- Provider travel distance is a profile-level setting shared by every skill.
-- Remove the obsolete per-skill override from existing JSON records so there
-- is only one persisted source of truth.
UPDATE provider_skills
SET details = details - 'maxTravelDistanceKm',
    updated_at = NOW()
WHERE jsonb_typeof(details) = 'object'
  AND details ? 'maxTravelDistanceKm';

UPDATE onboarding_drafts
SET skills = (
  SELECT COALESCE(
    jsonb_agg(
      CASE
        WHEN jsonb_typeof(skill) = 'object' THEN skill - 'maxTravelDistanceKm'
        ELSE skill
      END
    ),
    '[]'::jsonb
  )
  FROM jsonb_array_elements(skills) AS elements(skill)
),
updated_at = NOW()
WHERE jsonb_typeof(skills) = 'array'
  AND skills::text LIKE '%maxTravelDistanceKm%';
