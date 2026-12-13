-- Enforce ISBN uniqueness in the database. MySQL and MariaDB allow multiple
-- NULL ISBNs in a unique index. This migration intentionally fails if
-- conflicting ISBNs have appeared since the preflight duplicate check.
USE library_management;

SET @books_isbn_unique_sql = IF(
    (
        SELECT COUNT(*)
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'books'
          AND INDEX_NAME = 'uq_books_isbn'
    ) = 0,
    'ALTER TABLE books ADD UNIQUE KEY uq_books_isbn (isbn)',
    'SELECT 1'
);
PREPARE books_isbn_unique_stmt FROM @books_isbn_unique_sql;
EXECUTE books_isbn_unique_stmt;
DEALLOCATE PREPARE books_isbn_unique_stmt;
