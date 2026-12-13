// Shared MySQL connection pool.
// Source: src/config/database.js. Task: shared infrastructure (group leader).
// ASSUMPTION: the file does `module.exports = pool` and the pool is mysql2/promise. If it exports { pool }, change this line only.
const pool = require('../config/database');

function executorFor(connection) {
  return connection || pool;
}

async function withTransaction(work) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

function mapPayment(row) {
  if (!row) return null;
  return {
    id: row.id,
    fineId: row.fine_id,
    memberId: row.member_id,
    phone: row.phone,
    amount: Number(row.amount),
    checkoutRequestId: row.checkout_request_id,
    merchantRequestId: row.merchant_request_id,
    status: row.status,
    mpesaReceipt: row.mpesa_receipt,
    resultCode: row.result_code,
    resultDesc: row.result_desc,
    initiatedAt: row.initiated_at,
    completedAt: row.completed_at
  };
}

/* ---------- Members, books and authors (read-only) ---------- */

async function findMemberByRegNo(regNo) {
  const [rows] = await pool.query(
    'SELECT id, reg_no, full_name, member_type, is_active FROM members WHERE reg_no = ? LIMIT 1',
    [regNo]
  );
  if (!rows[0]) return null;
  return {
    id: rows[0].id,
    regNo: rows[0].reg_no,
    fullName: rows[0].full_name,
    memberType: rows[0].member_type,
    isActive: Boolean(rows[0].is_active)
  };
}

async function findMemberById(memberId) {
  const [rows] = await pool.query('SELECT id, phone FROM members WHERE id = ? LIMIT 1', [memberId]);
  if (!rows[0]) return null;
  return { id: rows[0].id, phone: rows[0].phone };
}

async function countUnpaidFinesForMember(memberId) {
  const [rows] = await pool.query(
    "SELECT COUNT(*) AS unpaid_count FROM fines INNER JOIN loans ON loans.id = fines.loan_id WHERE loans.member_id = ? AND fines.status = 'unpaid'",
    [memberId]
  );
  return Number(rows[0].unpaid_count);
}

async function findBookByIsbn(isbn) {
  const [rows] = await pool.query(
    'SELECT id, isbn, title, description, publisher, published_year, category_id, total_copies FROM books WHERE isbn = ? LIMIT 1',
    [isbn]
  );
  if (!rows[0]) return null;
  return {
    id: rows[0].id,
    isbn: rows[0].isbn,
    title: rows[0].title,
    description: rows[0].description,
    publisher: rows[0].publisher,
    publishedYear: rows[0].published_year,
    categoryId: rows[0].category_id,
    totalCopies: rows[0].total_copies
  };
}

async function findAuthorsByBookId(bookId) {
  const [rows] = await pool.query(
    'SELECT authors.id, authors.name FROM book_authors INNER JOIN authors ON authors.id = book_authors.author_id WHERE book_authors.book_id = ? ORDER BY authors.name',
    [bookId]
  );
  return rows.map((row) => ({ id: row.id, name: row.name }));
}

async function findAuthorsByNames(names) {
  if (!names || names.length === 0) return [];
  const [rows] = await pool.query('SELECT id, name FROM authors WHERE name IN (?)', [names]);
  return rows.map((row) => ({ id: row.id, name: row.name }));
}

/* ---------- Fines (B5 owns this table; see notes on markFinePaid) ---------- */

async function findFineById(fineId, connection, lock = false) {
  const sql =
    'SELECT fines.id, fines.loan_id, fines.amount, fines.status, loans.member_id ' +
    'FROM fines INNER JOIN loans ON loans.id = fines.loan_id ' +
    `WHERE fines.id = ?${lock ? ' FOR UPDATE' : ''}`;
  const [rows] = await executorFor(connection).query(sql, [fineId]);
  if (!rows[0]) return null;
  return {
    id: rows[0].id,
    loanId: rows[0].loan_id,
    memberId: rows[0].member_id,
    amount: Number(rows[0].amount),
    status: rows[0].status
  };
}

// B5 DEPENDENCY: when Brian's fines.repository exposes a "mark fine paid" function,
// replace markFinePaid and the fines UPDATE in setPaymentReceipt with a call to it inside the same transaction.
async function markFinePaid(fineId, receipt, connection) {
  await executorFor(connection).query(
    "UPDATE fines SET status = 'paid', paid_at = UTC_TIMESTAMP(3), mpesa_receipt = ? WHERE id = ? AND status = 'unpaid'",
    [receipt || null, fineId]
  );
}

/* ---------- M-Pesa payments (table owned by B8) ---------- */

async function expireStalePendingPayments(fineId, minutes, connection) {
  await executorFor(connection).query(
    "UPDATE mpesa_payments SET status = 'timeout', result_desc = 'Payment request expired before Daraja confirmed it', completed_at = UTC_TIMESTAMP(3) WHERE fine_id = ? AND status = 'pending' AND checkout_request_id IS NULL AND initiated_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? MINUTE)",
    [fineId, minutes]
  );
}

async function findPendingPaymentForFine(fineId, connection) {
  const [rows] = await executorFor(connection).query(
    "SELECT * FROM mpesa_payments WHERE fine_id = ? AND status = 'pending' LIMIT 1",
    [fineId]
  );
  return mapPayment(rows[0]);
}

async function findPaymentByIdempotencyKey(storedKey, connection) {
  const [rows] = await executorFor(connection).query(
    'SELECT * FROM mpesa_payments WHERE idempotency_key = ?',
    [storedKey]
  );
  return mapPayment(rows[0]);
}

async function findPaymentByCheckoutRequestId(checkoutRequestId, connection, lock = false) {
  const [rows] = await executorFor(connection).query(
    `SELECT * FROM mpesa_payments WHERE checkout_request_id = ?${lock ? ' FOR UPDATE' : ''}`,
    [checkoutRequestId]
  );
  return mapPayment(rows[0]);
}

async function createPayment({ fineId, memberId, phone, amount, storedKey }, connection) {
  const [result] = await executorFor(connection).query(
    "INSERT INTO mpesa_payments (fine_id, member_id, phone, amount, status, idempotency_key, initiated_at) VALUES (?, ?, ?, ?, 'pending', ?, UTC_TIMESTAMP(3))",
    [fineId, memberId, phone, amount, storedKey || null]
  );
  return result.insertId;
}

async function attachCheckoutIds(paymentId, checkoutRequestId, merchantRequestId) {
  await pool.query(
    'UPDATE mpesa_payments SET checkout_request_id = ?, merchant_request_id = ? WHERE id = ?',
    [checkoutRequestId, merchantRequestId, paymentId]
  );
}

async function markPaymentFailed(paymentId, resultDesc) {
  await pool.query(
    "UPDATE mpesa_payments SET status = 'failed', result_desc = ?, completed_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'pending'",
    [String(resultDesc || '').slice(0, 255), paymentId]
  );
}

async function updatePaymentResult(paymentId, { status, resultCode, resultDesc, receipt }, connection) {
  await executorFor(connection).query(
    'UPDATE mpesa_payments SET status = ?, result_code = ?, result_desc = ?, mpesa_receipt = ?, completed_at = UTC_TIMESTAMP(3) WHERE id = ?',
    [status, resultCode, String(resultDesc || '').slice(0, 255), receipt || null, paymentId]
  );
}

// Keeps the receipt from a callback that Daraja has not yet confirmed, so a later status refresh can settle with it.
async function savePendingReceipt(checkoutRequestId, receipt) {
  await pool.query(
    "UPDATE mpesa_payments SET mpesa_receipt = ? WHERE checkout_request_id = ? AND status = 'pending'",
    [receipt, checkoutRequestId]
  );
}

async function setPaymentReceipt(paymentId, fineId, receipt, connection) {
  const executor = executorFor(connection);
  await executor.query('UPDATE mpesa_payments SET mpesa_receipt = ? WHERE id = ?', [receipt, paymentId]);
  await executor.query(
    "UPDATE fines SET mpesa_receipt = ? WHERE id = ? AND status = 'paid' AND mpesa_receipt IS NULL",
    [receipt, fineId]
  );
}

module.exports = {
  withTransaction,
  findMemberByRegNo,
  findMemberById,
  countUnpaidFinesForMember,
  findBookByIsbn,
  findAuthorsByBookId,
  findAuthorsByNames,
  findFineById,
  markFinePaid,
  expireStalePendingPayments,
  findPendingPaymentForFine,
  findPaymentByIdempotencyKey,
  findPaymentByCheckoutRequestId,
  createPayment,
  attachCheckoutIds,
  markPaymentFailed,
  updatePaymentResult,
  savePendingReceipt,
  setPaymentReceipt
};