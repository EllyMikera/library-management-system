// All SQL for books lives here only. Matches database/schema.sql:
// books(id, isbn, title, description, publisher, published_year, category_id, total_copies)
// book_authors(book_id, author_id); loans(book_id, returned_at NULL = active)
const pool = require('../config/database');
const withTransaction = require('../utils/with-transaction');

const SORTABLE = ['id', 'title', 'published_year', 'publisher', 'isbn'];

const AVAILABLE = `(b.total_copies - (SELECT COUNT(*) FROM loans l
  WHERE l.book_id = b.id AND l.returned_at IS NULL)) AS available_copies`;

const AUTHORS = `(SELECT JSON_ARRAYAGG(ba.author_id) FROM book_authors ba
  WHERE ba.book_id = b.id) AS author_ids`;

async function list({ q, category_id, page, limit, sort }) {
  const where = [];
  const params = [];
  if (q) {
    where.push('(b.title LIKE ? OR b.isbn LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  if (category_id !== undefined) {
    where.push('b.category_id = ?');
    params.push(category_id);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  let column = 'id';
  let direction = 'ASC';
  if (sort) {
    const name = sort.replace(/^-/, '');
    if (SORTABLE.includes(name)) {
      column = name;
      direction = sort.startsWith('-') ? 'DESC' : 'ASC';
    }
  }

  const [rows] = await pool.query(
    `SELECT b.*, ${AVAILABLE}, ${AUTHORS} FROM books b ${clause}
     ORDER BY b.${column} ${direction} LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit]
  );
  const [[{ total }]] = await pool.query(
    `SELECT COUNT(*) AS total FROM books b ${clause}`, params
  );
  return { rows, total };
}

async function findById(id) {
  const [rows] = await pool.query(
    `SELECT b.*, ${AVAILABLE}, ${AUTHORS} FROM books b WHERE b.id = ?`, [id]);
  return rows[0] || null;
}

async function findByIsbn(isbn) {
  const [rows] = await pool.query('SELECT id, isbn FROM books WHERE isbn = ?', [isbn]);
  return rows[0] || null;
}

async function categoryExists(id) {
  const [rows] = await pool.query('SELECT id FROM categories WHERE id = ?', [id]);
  return rows.length > 0;
}

async function countMissingAuthors(authorIds) {
  if (!authorIds || !authorIds.length) return 0;
  const [rows] = await pool.query('SELECT id FROM authors WHERE id IN (?)', [authorIds]);
  return authorIds.length - rows.length;
}

async function countActiveLoans(bookId) {
  const [[{ n }]] = await pool.query(
    'SELECT COUNT(*) AS n FROM loans WHERE book_id = ? AND returned_at IS NULL', [bookId]);
  return n;
}

async function countAllLoans(bookId) {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM loans WHERE book_id = ?', [bookId]);
  return n;
}

async function countReservations(bookId) {
  const [[{ n }]] = await pool.query(
    'SELECT COUNT(*) AS n FROM reservations WHERE book_id = ?', [bookId]);
  return n;
}

async function setAuthors(conn, bookId, authorIds) {
  await conn.query('DELETE FROM book_authors WHERE book_id = ?', [bookId]);
  if (authorIds && authorIds.length) {
    await conn.query('INSERT INTO book_authors (book_id, author_id) VALUES ?',
      [authorIds.map((a) => [bookId, a])]);
  }
}

async function create(input) {
  const id = await withTransaction(pool, async (conn) => {
    const [r] = await conn.query(
      `INSERT INTO books (isbn, title, description, publisher, published_year, category_id, total_copies)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [input.isbn ?? null, input.title, input.description ?? null, input.publisher ?? null,
       input.published_year ?? null, input.category_id ?? null, input.total_copies]);
    await setAuthors(conn, r.insertId, input.author_ids);
    return r.insertId;
  }, 'Book creation');
  return findById(id);
}

async function replace(id, input) {
  await withTransaction(pool, async (conn) => {
    await conn.query(
      `UPDATE books SET isbn=?, title=?, description=?, publisher=?, published_year=?,
         category_id=?, total_copies=? WHERE id=?`,
      [input.isbn ?? null, input.title, input.description ?? null, input.publisher ?? null,
       input.published_year ?? null, input.category_id ?? null, input.total_copies, id]);
    await setAuthors(conn, id, input.author_ids || []);
  }, 'Book replacement');
  return findById(id);
}

async function update(id, patch) {
  const { author_ids, ...columns } = patch;
  await withTransaction(pool, async (conn) => {
    const keys = Object.keys(columns);
    if (keys.length) {
      // safe only because Joi's bookPatch whitelists the keys
      await conn.query(`UPDATE books SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
        [...keys.map((k) => columns[k]), id]);
    }
    if (author_ids) await setAuthors(conn, id, author_ids);
  }, 'Book update');
  return findById(id);
}

async function remove(id) {
  await pool.query('DELETE FROM books WHERE id = ?', [id]);
}

module.exports = {
  list, findById, findByIsbn, categoryExists, countMissingAuthors,
  countActiveLoans, countAllLoans, countReservations, create, replace, update, remove,
};
