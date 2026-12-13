const pool = require('../config/database');
const runTransaction = require('../utils/with-transaction');

// Data access for the members module. ALL SQL for members lives in this file.
// Tables (see database/schema.sql):
//   members(id, reg_no, full_name, email, phone, member_type, is_active)
//   member_credentials(member_id, password_hash, account_role)   <- written only when a password is given
// New logins get the schema default account_role ('student'); a role is never taken from a request.

const MEMBER_COLUMNS = 'id, reg_no, full_name, email, phone, member_type, is_active';

// Columns a member may change through PATCH. Fixed list, so no user input reaches SQL as a column name.
const UPDATABLE_COLUMNS = ['full_name', 'email', 'phone'];

// Credentials are never selected here, so a password hash can never leak into a response.
function toMember(row) {
  if (!row) return null;
  return {
    id: row.id,
    reg_no: row.reg_no,
    full_name: row.full_name,
    email: row.email,
    phone: row.phone,
    member_type: row.member_type,
    is_active: Boolean(row.is_active),
  };
}

async function findAll({ limit, offset }) {
  const [rows] = await pool.query(
    `SELECT ${MEMBER_COLUMNS} FROM members ORDER BY id DESC LIMIT ? OFFSET ?`,
    [limit, offset],
  );
  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM members');

  return { rows: rows.map(toMember), total: Number(total) };
}

async function findById(id) {
  const [rows] = await pool.query(`SELECT ${MEMBER_COLUMNS} FROM members WHERE id = ?`, [id]);
  return toMember(rows[0]);
}

async function findByIdForUpdate(id, connection) {
  const [rows] = await connection.query(
    `SELECT ${MEMBER_COLUMNS} FROM members WHERE id = ? FOR UPDATE`,
    [id],
  );
  return toMember(rows[0]);
}

async function findByRegNo(regNo) {
  const [rows] = await pool.query(`SELECT ${MEMBER_COLUMNS} FROM members WHERE reg_no = ?`, [regNo]);
  return toMember(rows[0]);
}

async function findByEmail(email) {
  const [rows] = await pool.query(`SELECT ${MEMBER_COLUMNS} FROM members WHERE email = ?`, [email]);
  return toMember(rows[0]);
}

// The member row and the login row are created together or not at all.
async function create({ regNo, fullName, email, phone, memberType, passwordHash }) {
  const id = await withTransaction(async (connection) => {
    const [result] = await connection.query(
      `INSERT INTO members (reg_no, full_name, email, phone, member_type, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [regNo, fullName, email, phone ?? null, memberType],
    );
    if (passwordHash) {
      await connection.query(
        'INSERT INTO member_credentials (member_id, password_hash) VALUES (?, ?)',
        [result.insertId, passwordHash],
      );
    }
    return result.insertId;
  }, 'Member registration');
  return findById(id);
}

async function update(id, changes) {
  const columns = UPDATABLE_COLUMNS.filter((column) => changes[column] !== undefined);
  if (columns.length) {
    const assignments = columns.map((column) => `${column} = ?`).join(', ');
    await pool.query(`UPDATE members SET ${assignments} WHERE id = ?`, [
      ...columns.map((column) => changes[column]),
      id,
    ]);
  }
  return findById(id);
}

async function setActive(id, isActive, connection) {
  const executor = connection || pool;
  await executor.query('UPDATE members SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, id]);
  if (!connection) return findById(id);
  const [rows] = await connection.query(`SELECT ${MEMBER_COLUMNS} FROM members WHERE id = ?`, [id]);
  return toMember(rows[0]);
}

async function withTransaction(callback, operation = 'Member transaction') {
  return runTransaction(pool, callback, operation);
}

module.exports = {
  findAll,
  findById,
  findByIdForUpdate,
  findByRegNo,
  findByEmail,
  create,
  update,
  setActive,
  withTransaction,
};
