# Library Management System – Database Setup

## 1. Overview

This directory contains the shared database schema for the Kisii University Library Management System API.

All backend team members must use this schema to maintain consistency across modules.

**Database standards:**
- Target database: MySQL 8.0.16+
- Compatible local alternative: MariaDB 11.8+
- Database name: `library_management`
- Storage engine: InnoDB
- Character encoding: `utf8mb4`
- Table and column naming: `snake_case`
- Timestamp convention: UTC

## 2. Database Structure

The schema contains ten tables:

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

You should see all ten tables listed above.

**Important:** The schema is intended for initial database setup. Do not import it repeatedly into an existing database because the tables already exist.

## 7. Configure Environment Variables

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

### Stateless logout

Authentication uses bearer JWTs without server-side sessions or a token blacklist. There is no logout endpoint; clients log out by deleting their stored token. A token remains usable until `JWT_EXPIRES_IN` unless its account is deactivated or its database role changes, which the API checks on protected requests.

## 8. Backend Integration Conventions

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

## 9. Important Notes

- This schema is the shared database contract for the backend team.
- All modules must use the same tables and relationships.
- Do not independently create alternative versions of existing tables.
- Any proposed schema changes must be communicated and agreed upon before implementation.
- Do not store credentials or secrets in source-controlled files.
- Before deploying this role change to an existing database, run `database/migrations/2026-12-13-standardize-account-roles.sql` to map `member` to `student` and `librarian` to `staff`.
- New credentials default to `student`; `staff` must be granted by a trusted administrator and must never be accepted from public registration input.

## 10. Add Sample Data

After importing the schema, add the sample catalogue:

```bash
mysql -u library_api -p library_management < database/seed.sql
```

The seed adds 10 categories, 10 authors, 10 books, and their author links. It is
safe to run repeatedly because existing records are updated rather than duplicated.

## 11. Files

```text
database/
├── README.md
├── schema.sql
├── migrations/
│   └── 2026-12-13-standardize-account-roles.sql
└── seed.sql
```

`schema.sql` contains the database structure.

`migrations/` contains the account-role migration for existing installations.

`seed.sql` contains sample catalogue data.

`README.md` documents setup and integration conventions.
