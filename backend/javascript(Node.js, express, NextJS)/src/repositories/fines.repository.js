const pool = require('../config/database');

const fineSelect = `
  SELECT
    f.id,
    f.loan_id,
    l.member_id,
    f.amount,
    f.reason,
    f.status,
    f.issued_at,
    f.paid_at,
    m.full_name AS member_name,
    m.reg_no
  FROM fines f
  JOIN loans l ON l.id = f.loan_id
  JOIN members m ON m.id = l.member_id
`;

module.exports = {
  async list({ member_id, status, reason, limit, offset }) {
    const conditions = [];
    const values = [];

    if (member_id) {
      conditions.push('l.member_id = ?');
      values.push(member_id);
    }

    if (status) {
      conditions.push('f.status = ?');
      values.push(status);
    }

    if (reason) {
      conditions.push('f.reason = ?');
      values.push(reason);
    }

    const where = conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '';

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM fines f
       JOIN loans l ON l.id = f.loan_id
       ${where}`,
      values
    );

    const [rows] = await pool.query(
      `${fineSelect}
       ${where}
       ORDER BY f.issued_at DESC
       LIMIT ? OFFSET ?`,
      [...values, Number(limit), Number(offset)]
    );

    return {
      rows,
      total: Number(countRows[0].total),
    };
  },

  async findById(id) {
    const [rows] = await pool.query(
      `${fineSelect}
       WHERE f.id = ?
       LIMIT 1`,
      [id]
    );

    return rows[0] || null;
  },

  async getBalance(memberId) {
    const [rows] = await pool.query(
      `SELECT
         COALESCE(SUM(f.amount), 0) AS outstanding_balance,
         COUNT(*) AS unpaid_fines_count
       FROM fines f
       JOIN loans l ON l.id = f.loan_id
       WHERE l.member_id = ?
         AND f.status = 'unpaid'`,
      [memberId]
    );

    return {
      outstanding_balance: Number(rows[0].outstanding_balance),
      unpaid_fines_count: Number(rows[0].unpaid_fines_count),
    };
    },

  // Integrations calls this inside its payment transaction so the Fines module
  // remains the sole writer of fine status. See INTEGRATION_AUDIT_REPORT X-02.
  async markPaid(connection, fineId, receipt) {
    await connection.query(
      `UPDATE fines
       SET status = 'paid', paid_at = UTC_TIMESTAMP(3), mpesa_receipt = ?
       WHERE id = ? AND status = 'unpaid'`,
      [receipt || null, fineId]
    );
  },

  async setReceipt(connection, fineId, receipt) {
    await connection.query(
      `UPDATE fines
       SET mpesa_receipt = ?
       WHERE id = ? AND status = 'paid' AND mpesa_receipt IS NULL`,
      [receipt, fineId]
    );
  },

  async createForLoan(connection, { loan_id, amount, reason }) {
    const [existingRows] = await connection.query(
      `SELECT id
       FROM fines
       WHERE loan_id = ? AND reason = ?
       LIMIT 1
       FOR UPDATE`,
      [loan_id, reason]
    );

    if (existingRows.length > 0) {
      return null;
    }

    const [result] = await connection.query(
      `INSERT INTO fines (loan_id, amount, reason)
       VALUES (?, ?, ?)`,
      [loan_id, amount, reason]
    );

    const [rows] = await connection.query(
      `SELECT id, loan_id, amount, reason, status, issued_at
       FROM fines
       WHERE id = ?`,
      [result.insertId]
    );

    return rows[0];
  },
};
