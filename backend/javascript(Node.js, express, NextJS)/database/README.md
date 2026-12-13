# Library Management System – Database Setup

## 1. Overview

This directory contains the shared database schema for the Kisii University Library Management System API.

All backend team members must use this schema to maintain consistency across modules.

**Database standards:**
- Target database: MariaDB 11.8.9
- Also compatible with MySQL 8.0.16+
- Database name: `library_management`
- Storage engine: InnoDB
- Character encoding: `utf8mb4`
- Table and column naming: `snake_case`
- Timestamp convention: UTC

## 2. Database Structure

The schema contains eleven tables:

| Table | Description |
|---|---|
| categories | Book categories |
| authors | Author information |
| books | Library book catalogue |
| book_authors | Book-author relationships |
| members | Student and staff profiles |
| member_credentials | Authentication credentials and roles |
| loans | Borrowing and returns |
| reservations | Book reservations |
| fines | Library fines and payment records |
| notifications | Email and SMS notifications |
| mpesa_payments | M-Pesa payment attempts and results (Integrations) |

## 3. Requirements

Install MySQL 8.0.16+ or a compatible MariaDB version.

Ensure the database server is running before proceeding.

## 4. Create the Database

Connect to your local database server:

```bash
mysql -u root -p
```

Create the database:

```sql
CREATE DATABASE library_management
CHARACTER SET utf8mb4
COLLATE utf8mb4_unicode_ci;
```

## 5. Create an Application User

Do not use the root account in the Node.js application.

Create a dedicated local account:

```sql
CREATE USER 'library_api'@'localhost'
IDENTIFIED BY 'YOUR_LOCAL_PASSWORD';

GRANT ALL PRIVILEGES ON library_management.*
TO 'library_api'@'localhost';
```

Use your own strong password. Do not commit database passwords to GitHub.

## 6. Import the Schema

From the JavaScript backend directory, run:

```bash
mysql -u library_api -p library_management < database/schema.sql
```

Enter your local database password when prompted.

Verify the tables:

```bash
mysql -u library_api -p library_management
```

Then:

```sql
SHOW TABLES;
```

You should see all eleven tables listed above.

**Important:** The schema is intended for initial database setup. Do not import it repeatedly into an existing database because the tables already exist.

## 7. Reservation Lifecycle

Reservations use the `waiting`, `ready`, `fulfilled`, `cancelled`, and `expired`
statuses. The normal fulfillment lifecycle is `waiting → ready → fulfilled`.
Reservations may also be cancelled while active or marked expired when their
hold ends.

When a waiting reservation is promoted to `ready`, set `expires_at` to 48 hours
after that time, using UTC. The hold begins when the reservation becomes ready,
not when it was first placed. Once the hold expires without fulfillment, the
reservation should transition to `expired`; FIFO promotion should then consider
the oldest `waiting` reservation for the available book first. The existing
`idx_reservations_book_queue` index supports per-book queue ordering, while
`idx_reservations_status_expiry` supports finding ready reservations for expiry
processing. The schema defines these fields and indexes; application behavior
is implemented separately.

### Upgrade an existing database

Do not re-import `schema.sql` into an existing database. Apply the guarded
migration instead:

```bash
mariadb -u library_api -p library_management < database/migrations/20261213_reservations_lifecycle.sql
```

The migration checks `information_schema` before adding the enum member,
`expires_at` column, and status/expiry index, so it can safely be run again.
Afterward, verify the table with:

```sql
SHOW CREATE TABLE reservations;
```

The schema file describes new installations; running the migration is a
separate step that updates an existing database.

## 8. Configure Environment Variables

Create a `.env` file in the JavaScript backend root directory.

Example:

```env
NODE_ENV=development
PORT=3000

DB_HOST=localhost
DB_PORT=3306
DB_USER=library_api
DB_PASSWORD=YOUR_LOCAL_PASSWORD
DB_NAME=library_management

JWT_SECRET=replace_with_a_long_random_secret
JWT_EXPIRES_IN=1h
```

Replace the JWT placeholder with at least 32 cryptographically random bytes. The API rejects missing, short, whitespace-padded, and example-placeholder secrets.

Each developer must configure their own local credentials.

Never commit `.env` to GitHub. The committed `.env.example` should contain placeholders only.

## 9. Backend Integration Conventions

- Database table and column names use `snake_case`.
- API JSON properties use `snake_case`.
- JavaScript variables and functions use `camelCase`.
- Database queries belong in repositories.
- Business rules belong in services.
- Controllers handle HTTP requests and responses.
- All database timestamps must follow the UTC convention.
- `available_copies` is calculated from total copies and outstanding loans; it is not stored separately.
- Loan status is derived from the due date and return timestamp.
- Payment confirmation must be verified before a fine is marked as paid.

## 10. Important Notes

- This schema is the shared database contract for the backend team.
- All modules must use the same tables and relationships.
- Do not independently create alternative versions of existing tables.
- Any proposed schema changes must be communicated and agreed upon before implementation.
- Do not store credentials or secrets in source-controlled files.
- Reservation lifecycle upgrades are provided under `database/migrations/`.

## 11. Add Sample Data

After importing the schema, add the sample catalogue:

```bash
mysql -u library_api -p library_management < database/seed.sql
```

The seed adds 10 categories, 10 authors, 10 books, and their author links. It is
safe to run repeatedly because existing records are updated rather than duplicated.

### Demo login credentials (development only)

`seed.sql` creates member profiles only, and login joins through
`member_credentials`. To make the seeded members usable in a local environment,
run the demo credentials seed:

```bash
mysql --init-command='SET @ALLOW_DEMO_CREDENTIAL_SEED = 1' \
  -u library_api -p library_management < database/seed-demo-credentials.sql
```

Every seeded member can then log in with the password `DemoPass123!` using their
email address. The two seeded `member_type = 'staff'` profiles receive the
`staff` role. **Never run this file against production:** it defines shared,
publicly documented credentials. Without the explicit session variable shown
above, the SQL inserts no credentials. Set the variable only for a disposable
development database.

To promote a real account to staff without exposing role assignment through the
public registration API, update the credential row directly:

```sql
UPDATE member_credentials c
JOIN members m ON m.id = c.member_id
SET c.account_role = 'staff'
WHERE m.email = 'person@example.ac.ke';
```

## 12. Files

```text
database/
├── README.md
├── migrations/
│   ├── 20261213_member_credentials_role_values.sql
│   ├── 20261213_reservations_lifecycle.sql
│   ├── 20261213_unique_books_isbn.sql
│   └── 2026-12-13-standardize-account-roles.sql
├── seeds/
│   └── demo_seed.js
├── schema.sql
├── seed.sql
└── seed-demo-credentials.sql
```

`schema.sql` contains the database structure.

`migrations/` contains upgrades for existing databases. Use
`20261213_member_credentials_role_values.sql` for the guarded role conversion;
the older `2026-12-13-standardize-account-roles.sql` describes the same role
mapping and should not be scheduled as an additional migration.

`seed.sql` contains sample catalogue data.

`seed-demo-credentials.sql` contains demo-only login credentials (never production).

`seeds/demo_seed.js` adds the independent DEMO2 dataset in development.

`README.md` documents setup and integration conventions.
