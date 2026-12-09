-- 000120_estate_profile_codes.sql
-- Estate agencies/agents created via the admin UI never had an Access Code
-- (profile_reference_code) generated, so their public deep-link, QR code and
-- sign-in codes email had nothing to encode. New pages now get one on create
-- (estate.CreateAgency / CreateAgent). Backfill a unique 12-char code for any
-- existing estate page still missing one. profile_reference_code is UNIQUE;
-- md5(random()::text || id::text) is effectively unique per row.
UPDATE estate_agencies
   SET profile_reference_code = upper(substr(md5(random()::text || id::text), 1, 12)),
       updated_at = now()
 WHERE COALESCE(profile_reference_code, '') = '';

UPDATE estate_agents
   SET profile_reference_code = upper(substr(md5(random()::text || id::text), 1, 12)),
       updated_at = now()
 WHERE COALESCE(profile_reference_code, '') = '';
