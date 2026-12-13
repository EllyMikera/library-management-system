const REQUIRED_TABLES = Object.freeze([
  'authors',
  'book_authors',
  'books',
  'categories',
  'fines',
  'loans',
  'member_credentials',
  'members',
  'reservations',
]);

// Read-only schema probe. Payment tables are excluded because M-Pesa is an
// optional integration; Notifications are not part of the active application.
async function hasRequiredDatabaseSchema(pool) {
  const placeholders = REQUIRED_TABLES.map(() => '?').join(', ');
  const [rows] = await pool.query(
    `SELECT TABLE_NAME AS table_name
     FROM information_schema.tables
     WHERE table_schema = DATABASE()
       AND table_name IN (${placeholders})`,
    REQUIRED_TABLES
  );

  const availableTables = new Set(rows.map((row) => row.table_name));
  return REQUIRED_TABLES.every((table) => availableTables.has(table));
}

module.exports = { REQUIRED_TABLES, hasRequiredDatabaseSchema };
