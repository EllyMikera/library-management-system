const pool = require('../config/database');
const ApiError = require('../utils/ApiError');
const reservations = require('./reservations.repository');
const fines = require('./fines.repository');
const withTransaction = require('../utils/with-transaction');

const loanSelect = `
  SELECT
    l.id, l.book_id, l.member_id, l.borrowed_at, l.due_date,
    l.returned_at, l.renewal_count,
    b.title AS book_title,
    m.full_name AS member_name,
    m.reg_no,
    CASE
      WHEN l.returned_at IS NOT NULL THEN 'returned'
      WHEN l.due_date < UTC_DATE() THEN 'overdue'
      ELSE 'active'
    END AS status
  FROM loans l
  JOIN books b ON b.id = l.book_id
  JOIN members m ON m.id = l.member_id
`;

module.exports = {
  async list({ member_id, status, limit, offset }) {
    const conditions = [];
    const values = [];

    if (member_id) {
      conditions.push('l.member_id = ?');
      values.push(member_id);
    }

    if (status === 'returned') {
      conditions.push('l.returned_at IS NOT NULL');
    } else if (status === 'overdue') {
      conditions.push('l.returned_at IS NULL AND l.due_date < UTC_DATE()');
    } else if (status === 'active') {
      conditions.push('l.returned_at IS NULL AND l.due_date >= UTC_DATE()');
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total FROM loans l ${where}`,
      values
    );

    const [rows] = await pool.query(
      `${loanSelect} ${where}
       ORDER BY l.borrowed_at DESC
       LIMIT ? OFFSET ?`,
      [...values, Number(limit), Number(offset)]
    );

    return { rows, total: Number(countRows[0].total) };
  },

  async findById(id) {
    const [rows] = await pool.query(
      `${loanSelect} WHERE l.id = ? LIMIT 1`,
      [id]
    );
    return rows[0] || null;
  },

  async create({ bookId, memberId, dueDate }) {
    return withTransaction(pool, async (connection) => {
      // The book row is the allocation mutex. All borrowing, returns and
      // hold promotion for this book serialize on this row.
      const [books] = await connection.query(
        'SELECT id, total_copies, title FROM books WHERE id = ? FOR UPDATE',
        [bookId]
      );

      if (!books.length) throw new ApiError(404, 'Book not found');

      const [members] = await connection.query(
        'SELECT id, is_active FROM members WHERE id = ? FOR UPDATE',
        [memberId]
      );

      if (!members.length) throw new ApiError(404, 'Member not found');
      if (!members[0].is_active) {
        throw new ApiError(403, 'This member account is inactive');
      }

      const [fines] = await connection.query(
        `SELECT COUNT(*) AS total
         FROM fines f
         JOIN loans l ON l.id = f.loan_id
         WHERE l.member_id = ? AND f.status = 'unpaid'`,
        [memberId]
      );

      if (Number(fines[0].total) > 0) {
        throw new ApiError(403, 'Member has unpaid fines and cannot borrow');
      }

      // Expire stale holds and promote waiting members before calculating
      // availability. This runs on the same connection and transaction.
      await reservations.expireOverdueHoldsForBook(bookId, connection);

      const [ownReady] = await connection.query(
        `SELECT id FROM reservations
         WHERE book_id = ? AND member_id = ? AND status = 'ready'
           AND expires_at > UTC_TIMESTAMP(3)
         ORDER BY reserved_at ASC, id ASC
         LIMIT 1 FOR UPDATE`,
        [bookId, memberId]
      );

      const [activeRows] = await connection.query(
        `SELECT COUNT(*) AS total FROM loans
         WHERE book_id = ? AND returned_at IS NULL`,
        [bookId]
      );

      const [heldRows] = await connection.query(
        `SELECT COUNT(*) AS total FROM reservations
         WHERE book_id = ? AND status = 'ready'
           AND expires_at > UTC_TIMESTAMP(3)`,
        [bookId]
      );

      const active = Number(activeRows[0].total);
      const held = Number(heldRows[0].total);
      const totalCopies = Number(books[0].total_copies);
      const hasOwnHold = ownReady.length > 0;

      // A member may use their own held copy, but cannot take a copy held
      // for another member.
      const availableToMember = totalCopies - active - held + (hasOwnHold ? 1 : 0);

      if (availableToMember <= 0) {
        throw new ApiError(
          409,
          hasOwnHold
            ? 'The reserved copy is no longer available'
            : 'No available copies of this book'
        );
      }

      const [insert] = await connection.query(
        `INSERT INTO loans (book_id, member_id, due_date)
         VALUES (?, ?, ?)`,
        [bookId, memberId, dueDate]
      );

      if (hasOwnHold) {
        const fulfilled = await reservations.fulfillReservation(
          bookId,
          memberId,
          connection
        );

        if (!fulfilled) {
          throw new ApiError(
            409,
            'Your reservation hold expired or changed. Please try again.'
          );
        }
      }

      const [created] = await connection.query(
        `${loanSelect} WHERE l.id = ?`,
        [insert.insertId]
      );

      return created[0];
    }, 'Loan creation');
  },

  async returnLoan(id) {
    // Read the book ID first, then lock the book before locking the loan.
    // This keeps the lock order consistent with borrowing and promotion.
    const [initialRows] = await pool.query(
      'SELECT book_id FROM loans WHERE id = ? LIMIT 1',
      [id]
    );

    if (!initialRows.length) throw new ApiError(404, 'Loan not found');

    const bookId = initialRows[0].book_id;

    return withTransaction(pool, async (connection) => {
      const [books] = await connection.query(
        'SELECT id FROM books WHERE id = ? FOR UPDATE',
        [bookId]
      );

      if (!books.length) throw new ApiError(404, 'Book not found');

      const [loans] = await connection.query(
        `SELECT id, book_id, returned_at
         FROM loans WHERE id = ? FOR UPDATE`,
        [id]
      );

      if (!loans.length) throw new ApiError(404, 'Loan not found');

      if (Number(loans[0].book_id) !== Number(bookId)) {
        throw new ApiError(409, 'Loan book changed; please retry the return');
      }

      if (loans[0].returned_at) {
        throw new ApiError(409, 'This loan has already been returned');
      }

      await connection.query(
        'UPDATE loans SET returned_at = UTC_TIMESTAMP(3) WHERE id = ?',
        [id]
      );

      const [[returnDetails]] = await connection.query(
        `SELECT due_date, returned_at,
                GREATEST(DATEDIFF(DATE(returned_at), due_date), 0) AS overdue_days
         FROM loans WHERE id = ?`,
        [id]
      );

      if (Number(returnDetails.overdue_days) > 0) {
        await fines.createForLoan(connection, {
          loan_id: id,
          amount: Number(returnDetails.overdue_days) * 10,
          reason: 'overdue',
        });
      }

      // Expiry and promotion occur before commit, atomically with the return.
      await reservations.expireOverdueHoldsForBook(bookId, connection);

      const [updated] = await connection.query(
        `${loanSelect} WHERE l.id = ?`,
        [id]
      );

      return updated[0];
    }, 'Loan return');
  },

  async renew({ loanId, maxRenewals, loanPeriodDays }) {
    const [initialRows] = await pool.query(
      'SELECT book_id FROM loans WHERE id = ? LIMIT 1',
      [loanId]
    );

    if (!initialRows.length) throw new ApiError(404, 'Loan not found');

    const bookId = initialRows[0].book_id;

    return withTransaction(pool, async (connection) => {
      await connection.query(
        'SELECT id FROM books WHERE id = ? FOR UPDATE',
        [bookId]
      );

      const [loans] = await connection.query(
        `SELECT id, book_id, member_id, due_date, returned_at, renewal_count
         FROM loans WHERE id = ? FOR UPDATE`,
        [loanId]
      );

      if (!loans.length) throw new ApiError(404, 'Loan not found');

      const loan = loans[0];

      if (loan.returned_at) {
        throw new ApiError(409, 'A returned loan cannot be renewed');
      }

      if (Number(loan.renewal_count) >= maxRenewals) {
        throw new ApiError(409, 'Maximum loan renewal count reached');
      }

      const [members] = await connection.query(
        'SELECT id, is_active FROM members WHERE id = ? FOR UPDATE',
        [loan.member_id]
      );

      if (!members.length) throw new ApiError(404, 'Member not found');

      if (!members[0].is_active) {
        throw new ApiError(403, 'This member account is inactive');
      }

      const [reservationsRows] = await connection.query(
        `SELECT id
         FROM reservations
         WHERE book_id = ?
           AND member_id <> ?
           AND (
             status = 'waiting'
             OR (status = 'ready' AND expires_at > UTC_TIMESTAMP(3))
           )
         ORDER BY reserved_at ASC, id ASC
         LIMIT 1 FOR UPDATE`,
        [loan.book_id, loan.member_id]
      );

      if (reservationsRows.length) {
        throw new ApiError(409, 'This book is reserved by another member');
      }

      await connection.query(
        `UPDATE loans
         SET due_date = DATE_ADD(
           GREATEST(due_date, UTC_DATE()),
           INTERVAL ? DAY
         ),
         renewal_count = renewal_count + 1
         WHERE id = ?`,
        [loanPeriodDays, loanId]
      );

      const [updated] = await connection.query(
        `${loanSelect} WHERE l.id = ?`,
        [loanId]
      );

      return updated[0];
    }, 'Loan renewal');
  },
};
