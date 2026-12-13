
const pool = require('../config/database');

async function getMemberById(memberId) {
  const [rows] = await pool.execute(
    `SELECT id
     FROM members
     WHERE id = ?`,
    [memberId]
  );

  return rows[0] || null;
}

async function getMemberBorrowingHistory(memberId) {
  const [rows] = await pool.execute(
    `SELECT
       b.id AS book_id,
       b.title,
       b.description,
       c.name AS category,
       GROUP_CONCAT(DISTINCT a.name SEPARATOR ', ') AS authors,
       l.borrowed_at,
       l.returned_at
     FROM loans l
     INNER JOIN books b ON b.id = l.book_id
     LEFT JOIN categories c ON c.id = b.category_id
     LEFT JOIN book_authors ba ON ba.book_id = b.id
     LEFT JOIN authors a ON a.id = ba.author_id
     WHERE l.member_id = ?
     GROUP BY b.id, b.title, b.description, c.name,
              l.borrowed_at, l.returned_at
     ORDER BY l.borrowed_at DESC`,
    [memberId]
  );

  return rows;
}

async function getBooks(filters = {}) {
  const {
    categoryId,
    searchTerm,
    searchTerms,
    availableOnly = false,
    limit = 50,
    offset = 0,
  } = filters;

  const conditions = [];
  const params = [];
  const normalizedSearchTerms = (
    Array.isArray(searchTerms)
      ? searchTerms
      : searchTerm
        ? [searchTerm]
        : []
  ).filter((term) => typeof term === 'string' && term.trim());

  if (categoryId) {
    conditions.push('b.category_id = ?');
    params.push(categoryId);
  }

  if (normalizedSearchTerms.length > 0) {
    const termConditions = normalizedSearchTerms.map(
      () => '(b.title LIKE ? OR b.description LIKE ? OR a.name LIKE ?)'
    );

    conditions.push(`(${termConditions.join(' OR ')})`);

    normalizedSearchTerms.forEach((term) => {
      const pattern = `%${term.trim()}%`;
      params.push(pattern, pattern, pattern);
    });
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';
  // Availability must match the reservations and borrowing rules: an active
  // loan consumes a copy, and an unexpired ready hold also reserves one.
  // Correlated subqueries avoid multiplying rows when a book has both loans
  // and holds, so the same copy is never counted twice.
  const availableCopiesExpression = `b.total_copies
    - (
      SELECT COUNT(*) FROM loans l
      WHERE l.book_id = b.id AND l.returned_at IS NULL
    )
    - (
      SELECT COUNT(*) FROM reservations r
      WHERE r.book_id = b.id AND r.status = 'ready'
        AND r.expires_at > UTC_TIMESTAMP(3)
    )`;
  const havingClause = availableOnly
    ? `HAVING (${availableCopiesExpression}) > 0`
    : '';

  const [rows] = await pool.execute(
    `SELECT
       b.id AS book_id,
       b.isbn,
       b.title,
       b.description,
       b.publisher,
       b.published_year,
       b.category_id,
       c.name AS category,
       GROUP_CONCAT(DISTINCT a.name SEPARATOR ', ') AS authors,
       b.total_copies,
       (${availableCopiesExpression}) AS available_copies
     FROM books b
     LEFT JOIN categories c ON c.id = b.category_id
     LEFT JOIN book_authors ba ON ba.book_id = b.id
     LEFT JOIN authors a ON a.id = ba.author_id
     ${whereClause}
     GROUP BY
       b.id, b.isbn, b.title, b.description,
       b.publisher, b.published_year,
       b.category_id, c.name, b.total_copies
     ${havingClause}
     ORDER BY b.title ASC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return rows;
}

async function getBookCount(filters = {}) {
  const {
    categoryId,
    searchTerm,
    searchTerms,
    availableOnly = false,
  } = filters;

  const conditions = [];
  const params = [];
  const normalizedSearchTerms = (
    Array.isArray(searchTerms)
      ? searchTerms
      : searchTerm
        ? [searchTerm]
        : []
  ).filter((term) => typeof term === 'string' && term.trim());

  if (categoryId) {
    conditions.push('b.category_id = ?');
    params.push(categoryId);
  }

  if (normalizedSearchTerms.length > 0) {
    const termConditions = normalizedSearchTerms.map(
      () => '(b.title LIKE ? OR b.description LIKE ? OR a.name LIKE ?)'
    );

    conditions.push(`(${termConditions.join(' OR ')})`);

    normalizedSearchTerms.forEach((term) => {
      const pattern = `%${term.trim()}%`;
      params.push(pattern, pattern, pattern);
    });
  }

  if (availableOnly) {
    conditions.push(
      `(b.total_copies - (
        SELECT COUNT(*)
        FROM loans l
        WHERE l.book_id = b.id
          AND l.returned_at IS NULL
      ) - (
        SELECT COUNT(*)
        FROM reservations r
        WHERE r.book_id = b.id
          AND r.status = 'ready'
          AND r.expires_at > UTC_TIMESTAMP(3)
      )) > 0`
    );
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const [rows] = await pool.execute(
    `SELECT COUNT(DISTINCT b.id) AS total
     FROM books b
     LEFT JOIN book_authors ba ON ba.book_id = b.id
     LEFT JOIN authors a ON a.id = ba.author_id
     ${whereClause}`,
    params
  );

  return rows[0].total;
}

async function getCategories() {
  const [rows] = await pool.execute(
    'SELECT id, name, description FROM categories ORDER BY name ASC'
  );

  return rows;
}

async function getCategoryById(categoryId) {
  const [rows] = await pool.execute(
    'SELECT id, name, description FROM categories WHERE id = ?',
    [categoryId]
  );

  return rows[0] || null;
}

async function getBorrowingStatistics(categoryId, forecastDays) {
  const conditions = [];
  const params = [];

  if (categoryId) {
    conditions.push('b.category_id = ?');
    params.push(categoryId);
  }

  conditions.push(
    `l.borrowed_at >= DATE_SUB(
       UTC_TIMESTAMP(),
       INTERVAL 12 MONTH
     )`
  );

  const whereClause = `WHERE ${conditions.join(' AND ')}`;

  const [rows] = await pool.execute(
    `SELECT
       DATE_FORMAT(l.borrowed_at, '%Y-%m-%d') AS borrowing_date,
       COUNT(*) AS total_borrowings
     FROM loans l
     INNER JOIN books b ON b.id = l.book_id
     ${whereClause}
     GROUP BY DATE(l.borrowed_at)
     ORDER BY borrowing_date ASC`,
    params
  );

  return {
    forecastDays,
    history: rows,
  };
}

module.exports = {
  getMemberById,
  getMemberBorrowingHistory,
  getBooks,
  getBookCount,
  getCategories,
  getCategoryById,
  getBorrowingStatistics,
};
