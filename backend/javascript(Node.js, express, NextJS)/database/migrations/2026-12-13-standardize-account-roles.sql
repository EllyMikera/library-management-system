USE library_management;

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
