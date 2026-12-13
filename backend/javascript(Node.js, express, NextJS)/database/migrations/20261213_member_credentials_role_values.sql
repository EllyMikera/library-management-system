-- Standardize member_credentials.account_role on the application roles.
-- Mapping: member -> student; librarian -> staff.
-- Safe to rerun after completion. Only the role column and its values change;
-- credentials, primary keys, foreign keys, indexes, and unrelated columns stay intact.
-- Target: MariaDB 11.8+ / MySQL 8.0.16+.
USE library_management;

DELIMITER //

DROP PROCEDURE IF EXISTS migrate_20261213_member_credentials_role_values//

CREATE PROCEDURE migrate_20261213_member_credentials_role_values()
BEGIN
    DECLARE current_column_type VARCHAR(255) DEFAULT NULL;
    DECLARE current_default VARCHAR(255) DEFAULT NULL;
    DECLARE unexpected_roles BIGINT DEFAULT 0;

    SELECT COLUMN_TYPE, COLUMN_DEFAULT
      INTO current_column_type, current_default
      FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'member_credentials'
       AND COLUMN_NAME = 'account_role';

    IF current_column_type IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Role migration refused: member_credentials.account_role is missing';
    END IF;

    SELECT COUNT(*)
      INTO unexpected_roles
      FROM member_credentials
     WHERE account_role NOT IN ('member', 'librarian', 'student', 'staff');

    IF unexpected_roles > 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Role migration refused: unexpected account_role values exist';
    END IF;

    IF current_column_type = 'enum(''student'',''staff'')' THEN
        IF current_default IS NULL OR current_default <> 'student' THEN
            ALTER TABLE member_credentials
                MODIFY account_role ENUM('student', 'staff') NOT NULL DEFAULT 'student';
        END IF;
    ELSEIF current_column_type = 'enum(''member'',''librarian'')' THEN
        ALTER TABLE member_credentials
            MODIFY account_role
                ENUM('member', 'librarian', 'student', 'staff')
                NOT NULL DEFAULT 'student';

        UPDATE member_credentials
           SET account_role = CASE account_role
               WHEN 'member' THEN 'student'
               WHEN 'librarian' THEN 'staff'
               ELSE account_role
           END;

        ALTER TABLE member_credentials
            MODIFY account_role ENUM('student', 'staff') NOT NULL DEFAULT 'student';
    ELSEIF current_column_type = 'enum(''member'',''librarian'',''student'',''staff'')' THEN
        -- Resume safely if a prior run completed the widening step only.
        UPDATE member_credentials
           SET account_role = CASE account_role
               WHEN 'member' THEN 'student'
               WHEN 'librarian' THEN 'staff'
               ELSE account_role
           END;

        ALTER TABLE member_credentials
            MODIFY account_role ENUM('student', 'staff') NOT NULL DEFAULT 'student';
    ELSE
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Role migration refused: unsupported account_role enum definition';
    END IF;
END//

CALL migrate_20261213_member_credentials_role_values()//
DROP PROCEDURE migrate_20261213_member_credentials_role_values//

DELIMITER ;

-- Read-only post-migration checks (run separately):
-- SELECT COLUMN_TYPE, COLUMN_DEFAULT
--   FROM information_schema.COLUMNS
--  WHERE TABLE_SCHEMA = DATABASE()
--    AND TABLE_NAME = 'member_credentials'
--    AND COLUMN_NAME = 'account_role';
-- SELECT account_role, COUNT(*) FROM member_credentials GROUP BY account_role;
-- SELECT COUNT(*) AS credential_count FROM member_credentials;
-- SELECT COUNT(*) AS orphan_credentials
--   FROM member_credentials c
--   LEFT JOIN members m ON m.id = c.member_id
--  WHERE m.id IS NULL;
-- SELECT COUNT(*) AS duplicate_member_ids
--   FROM (SELECT member_id FROM member_credentials GROUP BY member_id
--         HAVING COUNT(*) > 1) d;
