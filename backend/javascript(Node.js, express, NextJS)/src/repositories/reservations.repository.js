const pool = require('../config/database');
const ApiError = require('../utils/ApiError');
const withTransaction = require('../utils/with-transaction');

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

async function findMemberEligibility(memberId) {
  const [rows] = await pool.query(
    `SELECT m.id, m.is_active,
       (SELECT COUNT(*) FROM fines f
        JOIN loans l ON l.id = f.loan_id
        WHERE l.member_id = m.id AND f.status = 'unpaid') AS unpaid_fines
     FROM members m WHERE m.id = ?`,
    [memberId]
  );
  if (!rows[0]) return null;
  return {
    id: rows[0].id,
    is_active: Boolean(rows[0].is_active),
    unpaid_fines: Number(rows[0].unpaid_fines),
  };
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
  return withTransaction(pool, async (connection) => {

    // Keep the same book -> member lock order as loan creation. This serializes
    // reservation creation with deactivation and prevents a late active hold.
    const [books] = await connection.query(
      'SELECT id, total_copies FROM books WHERE id = ? FOR UPDATE',
      [bookId]
    );
    if (!books.length) throw new ApiError(404, 'Book not found');

    const [members] = await connection.query(
      'SELECT id, is_active FROM members WHERE id = ? FOR UPDATE',
      [memberId]
    );
    if (!members.length) throw new ApiError(404, 'Member not found');
    if (!members[0].is_active) {
      throw new ApiError(403, 'Inactive members cannot place reservations');
    }

    const [unpaidFines] = await connection.query(
      `SELECT f.id
       FROM fines f
       JOIN loans l ON l.id = f.loan_id
       WHERE l.member_id = ? AND f.status = 'unpaid'
       LIMIT 1 FOR UPDATE`,
      [memberId]
    );
    if (unpaidFines.length > 0) {
      throw new ApiError(403, 'Members with unpaid fines cannot place reservations');
    }

    const [existing] = await connection.query(
      `SELECT id FROM reservations
       WHERE book_id = ? AND member_id = ?
         AND status IN ('waiting', 'ready')
         AND (status = 'waiting' OR expires_at > UTC_TIMESTAMP(3))
       ORDER BY reserved_at ASC, id ASC
       LIMIT 1 FOR UPDATE`,
      [bookId, memberId]
    );
    if (existing.length > 0) {
      throw new ApiError(409, 'You already have an active reservation for this book');
    }

    // These are locking reads so they observe committed inventory changes
    // even under REPEATABLE-READ. The book lock serializes allocation writers.
    const [activeLoans] = await connection.query(
      `SELECT id FROM loans
       WHERE book_id = ? AND returned_at IS NULL
       FOR UPDATE`,
      [bookId]
    );
    const [readyHolds] = await connection.query(
      `SELECT id FROM reservations
       WHERE book_id = ? AND status = 'ready'
         AND expires_at > UTC_TIMESTAMP(3)
       FOR UPDATE`,
      [bookId]
    );
    const availableCopies = Number(books[0].total_copies) - activeLoans.length - readyHolds.length;
    if (availableCopies > 0) {
      throw new ApiError(422, 'This book is available now, so it can be borrowed instead of reserved');
    }

    const [result] = await connection.query(
      `INSERT INTO reservations (book_id, member_id, status, reserved_at)
       VALUES (?, ?, 'waiting', UTC_TIMESTAMP(3))`,
      [bookId, memberId]
    );
    const [createdRows] = await connection.query(
      `${SELECT_RESERVATION} WHERE r.id = ?`,
      [result.insertId]
    );
    if (!createdRows.length) {
      throw new ApiError(500, 'Reservation could not be retrieved after creation');
    }

    return createdRows[0];
  }, 'Reservation creation');
}

async function cancelActiveForMember(memberId, connection) {
  const [readyRows] = await connection.query(
    `SELECT book_id FROM reservations
     WHERE member_id = ? AND status = 'ready'
     FOR UPDATE`,
    [memberId]
  );
  const [result] = await connection.query(
    `UPDATE reservations
     SET status = 'cancelled'
     WHERE member_id = ? AND status IN ('waiting', 'ready')`,
    [memberId]
  );
  return {
    affectedRows: result.affectedRows,
    releasedBookIds: [...new Set(readyRows.map((row) => Number(row.book_id)))],
  };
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
     ORDER BY reserved_at ASC, id ASC FOR UPDATE`,
    [bookId]
  );
  for (const candidate of waiting) {
    // Recheck member status with a current locking read. Deactivation can
    // overlap this reservation-first order, so the complete transaction paths
    // use bounded deadlock retries.
    const [members] = await connection.query(
      'SELECT is_active FROM members WHERE id = ? FOR UPDATE',
      [candidate.member_id]
    );
    if (!members.length || !members[0].is_active) continue;

    const [unpaidFines] = await connection.query(
      `SELECT f.id
       FROM fines f
       JOIN loans l ON l.id = f.loan_id
       WHERE l.member_id = ? AND f.status = 'unpaid'
       LIMIT 1 FOR UPDATE`,
      [candidate.member_id]
    );
    if (unpaidFines.length) continue;

    const [result] = await connection.query(
      `UPDATE reservations
       SET status = 'ready',
           expires_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 48 HOUR)
       WHERE id = ? AND status = 'waiting'`,
      [candidate.id]
    );

    if (result.affectedRows === 1) return { ...candidate, status: 'ready' };
  }

  return null;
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
    'SELECT total_copies FROM books WHERE id = ? FOR UPDATE',
    [bookId]
  );
  if (!books.length) return [];

  const promoted = [];

  while (true) {
    const [activeLoans] = await connection.query(
      `SELECT id FROM loans
       WHERE book_id = ? AND returned_at IS NULL
       FOR UPDATE`,
      [bookId]
    );

    const [readyHolds] = await connection.query(
      `SELECT id FROM reservations
       WHERE book_id = ? AND status = 'ready'
         AND expires_at > UTC_TIMESTAMP(3)
       FOR UPDATE`,
      [bookId]
    );

    if (activeLoans.length + readyHolds.length >= Number(books[0].total_copies)) {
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
  // Discover candidates outside the transaction so its REPEATABLE-READ view
  // is not established before it waits for each book's allocation lock.
  const [rows] = await pool.query(
    `SELECT DISTINCT book_id FROM reservations
     WHERE (status = 'ready' AND expires_at <= UTC_TIMESTAMP(3))
        OR status = 'waiting'
     ORDER BY book_id ASC`
  );

  return withTransaction(pool, async (connection) => {
    for (const row of rows) {
      const [books] = await connection.query(
        'SELECT id FROM books WHERE id = ? FOR UPDATE',
        [row.book_id]
      );
      if (!books.length) continue;
      await expireOverdueHoldsForBook(row.book_id, connection);
    }
    return rows.length;
  }, 'Reservation expiry sweep');
}

async function promoteWaitingForBook(bookId) {
  return withTransaction(pool, async (connection) => {
    const [books] = await connection.query(
      'SELECT id FROM books WHERE id = ? FOR UPDATE',
      [bookId]
    );
    if (!books.length) return [];
    return expireOverdueHoldsForBook(bookId, connection);
  }, 'Reservation promotion');
}

module.exports = {
  findAll,
  findById,
  findActiveByBookAndMember,
  findMemberEligibility,
  findBookAvailability,
  create,
  cancelActiveForMember,
  promoteWaitingForBook,
  markCancelled,
  fulfillReservation,
  expireOverdueHolds,
  expireOverdueHoldsForBook,
};
