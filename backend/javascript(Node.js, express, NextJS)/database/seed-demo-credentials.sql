-- =========================================================
-- DEMO-ONLY LOGIN CREDENTIALS
-- =========================================================
-- The main seed file (database/seed.sql) creates member profiles but no
-- member_credentials rows. Login joins through member_credentials, so seeded
-- members cannot sign in until credentials exist.
--
-- This file adds credentials for the demo members created by seed.sql.
-- Every demo account uses the password: DemoPass123!
--
-- WARNING: These are shared, publicly documented credentials. Never run this
-- file against a production database. Register real accounts through the API
-- and promote staff with the guarded SQL in database/README.md instead.
--
-- Safe to run repeatedly: existing rows are updated rather than duplicated.
-- The session guard makes the default invocation a no-op. Set it explicitly
-- only in a disposable development database when invoking the mysql client.

INSERT INTO member_credentials (member_id, password_hash, account_role)
SELECT
    m.id,
    '$2b$10$n./GzfvqhPa3pkLN5t6rRej9.7bCZcwsogBkYakMRlka8.hIYbova',
    CASE WHEN m.member_type = 'staff' THEN 'staff' ELSE 'student' END
FROM members m
WHERE m.email IN (
    'amina.wambui@example.ac.ke',
    'brian.ouma@example.ac.ke',
    'caroline.kiptoo@example.ac.ke',
    'dennis.kamau@example.ac.ke',
    'esther.odhiambo@example.ac.ke',
    'felix.ruto@example.ac.ke',
    'grace.njoroge@example.ac.ke',
    'harun.ali@example.ac.ke',
    'irene.mokaya@example.ac.ke',
    'james.cheruiyot@example.ac.ke'
)
  AND @ALLOW_DEMO_CREDENTIAL_SEED = 1
ON DUPLICATE KEY UPDATE
    password_hash = VALUES(password_hash),
    account_role = VALUES(account_role);
