-- Add the ready reservation status, hold expiry column if absent, and expiry index.
-- Safe to rerun: each schema change is guarded by information_schema checks.
-- Run against the library_management database.

USE library_management;

SET @reservations_status_sql = IF(
    (
        SELECT COUNT(*)
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'reservations'
          AND COLUMN_NAME = 'status'
          AND LOCATE(CONCAT(CHAR(39), 'ready', CHAR(39)), COLUMN_TYPE) = 0
    ) = 1,
    'ALTER TABLE reservations MODIFY COLUMN status ENUM(''waiting'', ''fulfilled'', ''cancelled'', ''expired'', ''ready'') NOT NULL DEFAULT ''waiting''',
    'SELECT 1'
);
PREPARE reservations_status_stmt FROM @reservations_status_sql;
EXECUTE reservations_status_stmt;
DEALLOCATE PREPARE reservations_status_stmt;

SET @reservations_expires_at_sql = IF(
    (
        SELECT COUNT(*)
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'reservations'
          AND COLUMN_NAME = 'expires_at'
    ) = 0,
    'ALTER TABLE reservations ADD COLUMN expires_at DATETIME(3) NULL AFTER reserved_at',
    'SELECT 1'
);
PREPARE reservations_expires_at_stmt FROM @reservations_expires_at_sql;
EXECUTE reservations_expires_at_stmt;
DEALLOCATE PREPARE reservations_expires_at_stmt;

SET @reservations_expiry_index_sql = IF(
    (
        SELECT COUNT(*)
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'reservations'
          AND INDEX_NAME = 'idx_reservations_status_expiry'
    ) = 0,
    'ALTER TABLE reservations ADD INDEX idx_reservations_status_expiry (status, expires_at)',
    'SELECT 1'
);
PREPARE reservations_expiry_index_stmt FROM @reservations_expiry_index_sql;
EXECUTE reservations_expiry_index_stmt;
DEALLOCATE PREPARE reservations_expiry_index_stmt;
