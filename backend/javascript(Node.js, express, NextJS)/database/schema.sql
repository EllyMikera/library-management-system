-- Kisii University Library Management System
-- Shared database schema
-- Target: MySQL 8.0.16+
-- Compatibility: MariaDB 11.8+
-- Database: library_management
--
-- Convention:
--   Table and column names: snake_case
--   Timestamp values: UTC, managed by the backend
--   Storage engine: InnoDB

USE library_management;

-- =========================================================
-- 1. CATEGORIES
-- =========================================================

CREATE TABLE categories (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    description TEXT,

    UNIQUE KEY uq_categories_name (name)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 2. AUTHORS
-- =========================================================

CREATE TABLE authors (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    bio TEXT,

    KEY idx_authors_name (name)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 3. BOOKS
-- =========================================================

CREATE TABLE books (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    isbn VARCHAR(20),
    title VARCHAR(255) NOT NULL,
    description TEXT,
    publisher VARCHAR(150),
    published_year SMALLINT UNSIGNED,
    category_id INT UNSIGNED,
    total_copies INT UNSIGNED NOT NULL DEFAULT 1,

    CONSTRAINT chk_books_total_copies
        CHECK (total_copies >= 1),

    CONSTRAINT fk_books_category
        FOREIGN KEY (category_id)
        REFERENCES categories(id)
        ON DELETE RESTRICT,

    UNIQUE KEY uq_books_isbn (isbn),
    KEY idx_books_title (title),
    KEY idx_books_category_id (category_id)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 4. BOOK AUTHORS
-- Many-to-many relationship between books and authors
-- =========================================================

CREATE TABLE book_authors (
    book_id INT UNSIGNED NOT NULL,
    author_id INT UNSIGNED NOT NULL,

    PRIMARY KEY (book_id, author_id),

    CONSTRAINT fk_book_authors_book
        FOREIGN KEY (book_id)
        REFERENCES books(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_book_authors_author
        FOREIGN KEY (author_id)
        REFERENCES authors(id)
        ON DELETE CASCADE,

    KEY idx_book_authors_author_id (author_id)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 5. MEMBERS
-- =========================================================

CREATE TABLE members (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    reg_no VARCHAR(30) NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone VARCHAR(30),
    member_type ENUM('student', 'staff'),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    UNIQUE KEY uq_members_reg_no (reg_no),
    UNIQUE KEY uq_members_email (email),
    KEY idx_members_full_name (full_name)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 6. MEMBER CREDENTIALS
-- Authentication details are separated from member profiles.
-- =========================================================

CREATE TABLE member_credentials (
    member_id INT UNSIGNED PRIMARY KEY,
    password_hash VARCHAR(255) NOT NULL,
    account_role ENUM('student', 'staff') NOT NULL DEFAULT 'student',

    CONSTRAINT fk_member_credentials_member
        FOREIGN KEY (member_id)
        REFERENCES members(id)
        ON DELETE CASCADE
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 7. LOANS
-- Loan status is derived from returned_at and due_date.
-- =========================================================

CREATE TABLE loans (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    book_id INT UNSIGNED NOT NULL,
    member_id INT UNSIGNED NOT NULL,
    borrowed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    due_date DATE NOT NULL,
    returned_at DATETIME(3),
    renewal_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,

    CONSTRAINT fk_loans_book
        FOREIGN KEY (book_id)
        REFERENCES books(id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_loans_member
        FOREIGN KEY (member_id)
        REFERENCES members(id)
        ON DELETE RESTRICT,

    KEY idx_loans_book_returned (book_id, returned_at),
    KEY idx_loans_member_history (member_id, borrowed_at),
    KEY idx_loans_due_date (due_date)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 8. RESERVATIONS
-- =========================================================

CREATE TABLE reservations (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    book_id INT UNSIGNED NOT NULL,
    member_id INT UNSIGNED NOT NULL,
    reserved_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    expires_at DATETIME(3),
    status ENUM('waiting', 'fulfilled', 'cancelled', 'expired', 'ready')
        NOT NULL DEFAULT 'waiting',

    CONSTRAINT fk_reservations_book
        FOREIGN KEY (book_id)
        REFERENCES books(id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_reservations_member
        FOREIGN KEY (member_id)
        REFERENCES members(id)
        ON DELETE RESTRICT,

    KEY idx_reservations_book_queue (book_id, status, reserved_at),
    KEY idx_reservations_status_expiry (status, expires_at),
    KEY idx_reservations_member_history (member_id, reserved_at)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 9. FINES
-- M-Pesa payment confirmation must be verified by the backend.
-- =========================================================

CREATE TABLE fines (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    loan_id INT UNSIGNED NOT NULL,
    amount DECIMAL(12,2) NOT NULL,
    reason ENUM('overdue', 'damage') NOT NULL,
    status ENUM('unpaid', 'paid') NOT NULL DEFAULT 'unpaid',
    issued_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    paid_at DATETIME(3),
    mpesa_receipt VARCHAR(100),

    CONSTRAINT chk_fines_amount
        CHECK (amount > 0),

    CONSTRAINT fk_fines_loan
        FOREIGN KEY (loan_id)
        REFERENCES loans(id)
        ON DELETE RESTRICT,

    KEY idx_fines_loan_status (loan_id, status),
    KEY idx_fines_issued_at (issued_at)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 10. NOTIFICATIONS
-- =========================================================

CREATE TABLE notifications (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    member_id INT UNSIGNED NOT NULL,
    channel ENUM('email', 'sms') NOT NULL,
    subject VARCHAR(200),
    message TEXT NOT NULL,
    status ENUM('pending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
    queued_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    sent_at DATETIME(3),

    CONSTRAINT fk_notifications_member
        FOREIGN KEY (member_id)
        REFERENCES members(id)
        ON DELETE RESTRICT,

    KEY idx_notifications_member_queue (member_id, queued_at),
    KEY idx_notifications_status_queue (status, queued_at)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- 11. MPESA PAYMENTS
-- One row per STK Push attempt for a fine (External Integrations).
-- checkout_request_id is filled after Daraja accepts the request.
-- =========================================================

CREATE TABLE mpesa_payments (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    fine_id INT UNSIGNED NOT NULL,
    member_id INT UNSIGNED NOT NULL,
    phone VARCHAR(12) NOT NULL,
    amount DECIMAL(12,2) NOT NULL,
    checkout_request_id VARCHAR(64),
    merchant_request_id VARCHAR(64),
    status ENUM('pending', 'paid', 'failed', 'cancelled', 'timeout')
        NOT NULL DEFAULT 'pending',
    mpesa_receipt VARCHAR(100),
    result_code INT,
    result_desc VARCHAR(255),
    idempotency_key VARCHAR(64),
    initiated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    completed_at DATETIME(3),

    CONSTRAINT chk_mpesa_payments_amount
        CHECK (amount > 0),

    CONSTRAINT fk_mpesa_payments_fine
        FOREIGN KEY (fine_id)
        REFERENCES fines(id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_mpesa_payments_member
        FOREIGN KEY (member_id)
        REFERENCES members(id)
        ON DELETE RESTRICT,

    UNIQUE KEY uq_mpesa_payments_checkout (checkout_request_id),
    UNIQUE KEY uq_mpesa_payments_idempotency (idempotency_key),
    KEY idx_mpesa_payments_fine_status (fine_id, status),
    KEY idx_mpesa_payments_member_history (member_id, initiated_at)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


-- =========================================================
-- END OF SCHEMA
-- =========================================================
