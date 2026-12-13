const pool = require('../config/database');

// Persists and retrieves authentication data through the shared database pool.
async function findCredentialsByEmail(email) {
  const [rows] = await pool.query(
    `SELECT m.id AS member_id, m.is_active, c.password_hash, c.account_role
     FROM members m
     INNER JOIN member_credentials c ON c.member_id = m.id
     WHERE m.email = ?
     LIMIT 1`,
    [email],
  );

  return rows[0] || null;
}

async function findPrincipalById(memberId) {
  const [rows] = await pool.query(
    `SELECT m.id AS member_id, m.is_active, c.account_role
     FROM members m
     INNER JOIN member_credentials c ON c.member_id = m.id
     WHERE m.id = ?
     LIMIT 1`,
    [memberId],
  );

  return rows[0] || null;
}

module.exports = { findCredentialsByEmail, findPrincipalById };
