const pool = require('../config/database');

const SELECT_RESERVATION = `
  SELECT
    r.id, r.book_id, r.member_id, r.status, r.reserved_at, r.expires_at,
    CASE WHEN r.status = 'waiting' THEN (
      SELECT COUNT(*) FROM reservations q
      WHERE q.book_id = r.book_id AND q.status = 'waiting'
        AND (q.reserved_at < r.reserved_at
          OR (q.reserved_at = r.reserved_at AND q.id <= r.id))
    ) ELSE NULL END AS queue_position
  FROM reservations r
`;

async function findAll({ memberId, status, limit, offset }) {
  const conditions = [];
  const values = [];
  if (memberId) { conditions.push('r.member_id = ?'); values.push(memberId); }
  if (status) { conditions.push('r.status = ?'); values.push(status); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `${SELECT_RESERVATION} ${where} ORDER BY r.reserved_at DESC, r.id DESC LIMIT ? OFFSET ?`,
    [...values, limit, offset]
  );
  const [[{ total }]] = await pool.query(
    `SELECT COUNT(*) AS total FROM reservations r ${where}`, values
  );
  return { rows, total: Number(total) };
}

async function findById(id) {
  const [rows] = await pool.query(`${SELECT_RESERVATION} WHERE r.id = ?`, [id]);
  return rows[0] || null;
}

async function findActiveByBookAndMember(bookId, memberId) {
  const [rows] = await pool.query(
    `SELECT id FROM reservations
     WHERE book_id = ? AND member_id = ?
       AND status IN ('waiting', 'ready')
       AND (status = 'waiting' OR expires_at > UTC_TIMESTAMP(3))
     LIMIT 1`,
    [bookId, memberId]
  );
  return rows[0] || null;
}

async function findBookAvailability(bookId) {
  const [rows] = await pool.query(
    `SELECT b.id,
       CAST(b.total_copies AS SIGNED)
       - (SELECT COUNT(*) FROM loans l
          WHERE l.book_id = b.id AND l.returned_at IS NULL)
       - (SELECT COUNT(*) FROM reservations r
          WHERE r.book_id = b.id AND r.status = 'ready'
            AND r.expires_at > UTC_TIMESTAMP(3)) AS available_copies
     FROM books b WHERE b.id = ?`,
    [bookId]
  );
  if (!rows[0]) return null;
  return { id: rows[0].id, available_copies: Number(rows[0].available_copies) };
}

async function create({ bookId, memberId }) {
  const [result] = await pool.query(
    `INSERT INTO reservations (book_id, member_id, status, reserved_at)
     VALUES (?, ?, 'waiting', UTC_TIMESTAMP(3))`,
    [bookId, memberId]
  );
  return result.insertId;
}

async function markCancelled(id) {
  const [result] = await pool.query(
    `UPDATE reservations SET status = 'cancelled'
     WHERE id = ? AND status = 'waiting'`,
    [id]
  );
  return result.affectedRows > 0;
}

// Caller must already hold the corresponding books row lock.
// This helper promotes one queue member. Capacity is checked by the caller.
async function promoteOneWaitingForBook(bookId, connection) {
  const [waiting] = await connection.query(
    `SELECT id, member_id FROM reservations
     WHERE book_id = ? AND status = 'waiting'
     ORDER BY reserved_at ASC, id ASC LIMIT 1 FOR UPDATE`,
    [bookId]
  );
  if (!waiting.length) return null;

  const [result] = await connection.query(
    `UPDATE reservations
     SET status = 'ready',
         expires_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 48 HOUR)
     WHERE id = ? AND status = 'waiting'`,
    [waiting[0].id]
  );

  if (result.affectedRows !== 1) return null;
  return { ...waiting[0], status: 'ready' };
}

// Public single-promotion operation. It will not create a second live hold
// when the caller has not established that another copy is available.
async function promoteNextForBook(bookId, connection) {
  await connection.query(
    `UPDATE reservations
     SET status = 'expired'
     WHERE book_id = ? AND status = 'ready'
       AND expires_at <= UTC_TIMESTAMP(3)`,
    [bookId]
  );

  const [existing] = await connection.query(
    `SELECT id FROM reservations
     WHERE book_id = ? AND status = 'ready'
       AND expires_at > UTC_TIMESTAMP(3)
     ORDER BY reserved_at ASC, id ASC LIMIT 1 FOR UPDATE`,
    [bookId]
  );

  if (existing.length) return null;
  return promoteOneWaitingForBook(bookId, connection);
}
// Only the member with the unexpired ready hold may consume that held copy.
async function fulfillReservation(bookId, memberId, connection) {
  const [rows] = await connection.query(
    `SELECT id FROM reservations
     WHERE book_id = ? AND member_id = ? AND status = 'ready'
       AND expires_at > UTC_TIMESTAMP(3)
     ORDER BY reserved_at ASC, id ASC LIMIT 1 FOR UPDATE`,
    [bookId, memberId]
  );
  if (!rows.length) return false;

  const [result] = await connection.query(
    `UPDATE reservations SET status = 'fulfilled'
     WHERE id = ? AND status = 'ready'
       AND expires_at > UTC_TIMESTAMP(3)`,
    [rows[0].id]
  );
  return result.affectedRows === 1;
}

// Caller must hold the book row lock. Expired holds are released, then
// the waiting queue is promoted until every available copy is held.
async function expireOverdueHoldsForBook(bookId, connection) {
  await connection.query(
    `UPDATE reservations
     SET status = 'expired'
     WHERE book_id = ? AND status = 'ready'
       AND expires_at <= UTC_TIMESTAMP(3)`,
    [bookId]
  );

  const [books] = await connection.query(
    'SELECT total_copies FROM books WHERE id = ?',
    [bookId]
  );
  if (!books.length) return [];

  const promoted = [];

  while (true) {
    const [[{ active }]] = await connection.query(
      `SELECT COUNT(*) AS active FROM loans
       WHERE book_id = ? AND returned_at IS NULL`,
      [bookId]
    );

    const [[{ held }]] = await connection.query(
      `SELECT COUNT(*) AS held FROM reservations
       WHERE book_id = ? AND status = 'ready'
         AND expires_at > UTC_TIMESTAMP(3)`,
      [bookId]
    );

    if (Number(active) + Number(held) >= Number(books[0].total_copies)) {
      break;
    }

    const next = await promoteOneWaitingForBook(bookId, connection);
    if (!next) break;
    promoted.push(next);
  }

  return promoted;
}

// Background maintenance entry point. It locks books in ascending order,
// expires overdue holds, and promotes waiting members into newly free copies.
async function expireOverdueHolds() {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT DISTINCT book_id FROM reservations
       WHERE status = 'ready' AND expires_at <= UTC_TIMESTAMP(3)
       ORDER BY book_id ASC`
    );
    for (const row of rows) {
      await connection.query('SELECT id FROM books WHERE id = ? FOR UPDATE', [row.book_id]);
      await expireOverdueHoldsForBook(row.book_id, connection);
    }
    await connection.commit();
    return rows.length;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  findAll,
  findById,
  findActiveByBookAndMember,
  findBookAvailability,
  create,
  markCancelled,
  promoteNextForBook,
  fulfillReservation,
  expireOverdueHolds,
  expireOverdueHoldsForBook,
};
