#!/usr/bin/env node

const bcrypt = require('bcrypt');
const environment = require('../../src/config/environment');
const pool = require('../../src/config/database');
const { PASSWORD_SALT_ROUNDS } = require('../../src/services/members.service');
const withTransaction = require('../../src/utils/with-transaction');

const DEMO_PREFIX = 'DEMO2';
const DEMO_PASSWORD = '12345678';
let currentStage = 'startup';

const categories = [
  { key: 'computing', name: 'DEMO2 - Computing', description: 'Computer systems, software, and digital technologies.' },
  { key: 'research', name: 'DEMO2 - Research Methods', description: 'Research design, statistics, and academic inquiry.' },
  { key: 'literature', name: 'DEMO2 - Literature', description: 'Literature and writing from East Africa and beyond.' },
  { key: 'business', name: 'DEMO2 - Business and Economics', description: 'Business practice, economics, and public finance.' },
];

const authors = [
  { key: 'naliaka', name: 'Miriam Naliaka', bio: 'Fictional educator and writer created for the DEMO2 library dataset.' },
  { key: 'otieno', name: 'Peter Otieno', bio: 'Fictional computing lecturer created for the DEMO2 library dataset.' },
  { key: 'wambui', name: 'Grace Wambui', bio: 'Fictional research methods author created for the DEMO2 library dataset.' },
  { key: 'kiptoo', name: 'Daniel Kiptoo', bio: 'Fictional statistician created for the DEMO2 library dataset.' },
  { key: 'moraa', name: 'Lucy Moraa', bio: 'Fictional East African literature scholar created for the DEMO2 library dataset.' },
  { key: 'cheruiyot', name: 'James Cheruiyot', bio: 'Fictional economics writer created for the DEMO2 library dataset.' },
  { key: 'njoroge', name: 'Asha Njoroge', bio: 'Fictional information systems author created for the DEMO2 library dataset.' },
  { key: 'abdi', name: 'Hassan Abdi', bio: 'Fictional public finance lecturer created for the DEMO2 library dataset.' },
];

const books = [
  { key: 'data-structures', serial: 1, title: 'DEMO2: Data Structures in Practice', description: 'A student guide to data organization, algorithms, and implementation.', publisher: 'DEMO2 Academic Press', year: 2023, category: 'computing', copies: 3, authors: ['otieno', 'njoroge'] },
  { key: 'research-methods', serial: 2, title: 'DEMO2: Research Methods for University Students', description: 'An introduction to research questions, study design, and evidence.', publisher: 'DEMO2 Academic Press', year: 2022, category: 'research', copies: 2, authors: ['naliaka', 'wambui'] },
  { key: 'east-african-literature', serial: 3, title: 'DEMO2: East African Literature Reader', description: 'A fictional course reader on storytelling and literary traditions.', publisher: 'DEMO2 Academic Press', year: 2021, category: 'literature', copies: 1, authors: ['moraa', 'naliaka'] },
  { key: 'applied-statistics', serial: 4, title: 'DEMO2: Applied Statistics for Students', description: 'Foundational probability, data summaries, and statistical reasoning.', publisher: 'DEMO2 Academic Press', year: 2024, category: 'research', copies: 2, authors: ['kiptoo', 'wambui'] },
  { key: 'public-finance', serial: 5, title: 'DEMO2: Public Finance in Practice', description: 'A practical overview of budgets, taxation, and public services.', publisher: 'DEMO2 Academic Press', year: 2020, category: 'business', copies: 2, authors: ['cheruiyot', 'abdi'] },
  { key: 'digital-systems', serial: 6, title: 'DEMO2: Digital Systems and Networks', description: 'An introduction to computer systems, connectivity, and information services.', publisher: 'DEMO2 Academic Press', year: 2023, category: 'computing', copies: 2, authors: ['otieno', 'njoroge'] },
];

const members = [
  { key: 'student-001', regNo: 'DEMO2-ST-001', name: 'Amina Njeri Wambui', email: 'amina.wambui@example.com', role: 'student' },
  { key: 'student-002', regNo: 'DEMO2-ST-002', name: 'Brian Otieno Ouma', email: 'brian.ouma@example.com', role: 'student' },
  { key: 'student-003', regNo: 'DEMO2-ST-003', name: 'Caroline Chebet Kiptoo', email: 'caroline.kiptoo@example.com', role: 'student' },
  { key: 'student-004', regNo: 'DEMO2-ST-004', name: 'Dennis Mwangi Kamau', email: 'dennis.kamau@example.com', role: 'student' },
  { key: 'student-005', regNo: 'DEMO2-ST-005', name: 'Esther Akinyi Odhiambo', email: 'esther.odhiambo@example.com', role: 'student' },
  { key: 'student-006', regNo: 'DEMO2-ST-006', name: 'Felix Kiplangat Ruto', email: 'felix.ruto@example.com', role: 'student' },
  { key: 'student-007', regNo: 'DEMO2-ST-007', name: 'Grace Muthoni Njoroge', email: 'grace.njoroge@example.com', role: 'student' },
  { key: 'student-008', regNo: 'DEMO2-ST-008', name: 'Hassan Ali Mohamed', email: 'hassan.mohamed@example.com', role: 'student' },
  { key: 'staff-001', regNo: 'DEMO2-SF-001', name: 'Irene Nyanchama Mokaya', email: 'irene.mokaya@example.com', role: 'staff' },
  { key: 'staff-002', regNo: 'DEMO2-SF-002', name: 'James Kiplagat Cheruiyot', email: 'james.cheruiyot@example.com', role: 'staff' },
  { key: 'staff-003', regNo: 'DEMO2-SF-003', name: 'Lucy Moraa Nyaboke', email: 'lucy.nyaboke@example.com', role: 'staff' },
];

const requiredTables = [
  'categories', 'authors', 'books', 'book_authors', 'members',
  'member_credentials', 'loans', 'reservations', 'fines',
];

function emptyStats() {
  return Object.fromEntries([
    ...requiredTables,
    'notifications',
  ].map((table) => [table, { inserted: 0, updated: 0, skipped: 0 }]));
}

function isbn13(serial) {
  const body = `97899999${String(serial).padStart(4, '0')}`;
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

function dateOffset(days) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function timestampOffset(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 23).replace('T', ' ');
}

async function insertLookupRecord(connection, stats, table, lookupSql, lookupValues, insertSql, insertValues) {
  const [existing] = await connection.query(lookupSql, lookupValues);
  if (existing[0]) {
    stats[table].skipped += 1;
    return existing[0].id;
  }
  const [result] = await connection.query(insertSql, insertValues);
  stats[table].inserted += 1;
  return result.insertId;
}

async function seed() {
  if (environment.nodeEnv !== 'development') {
    throw new Error('Demo seed refused: NODE_ENV must be development.');
  }
  if (environment.database.database !== 'library_management') {
    throw new Error('Demo seed refused: configured database must be library_management.');
  }

  const [[target]] = await pool.query('SELECT DATABASE() AS database_name');
  if (target.database_name !== 'library_management') {
    throw new Error('Demo seed refused: active database is not library_management.');
  }

  const [tableRows] = await pool.query(
    `SELECT TABLE_NAME AS table_name
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE()`
  );
  const availableTables = new Set(tableRows.map((row) => row.table_name));
  const missingTables = requiredTables.filter((table) => !availableTables.has(table));
  if (missingTables.length) {
    throw new Error(`Demo seed refused: required schema tables are missing (${missingTables.join(', ')}).`);
  }
  const [[roleColumn]] = await pool.query(
    `SELECT COLUMN_TYPE AS column_type
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'member_credentials'
       AND COLUMN_NAME = 'account_role'`
  );
  if (!roleColumn || !roleColumn.column_type.includes("'student'") || !roleColumn.column_type.includes("'staff'")) {
    throw new Error('Demo seed refused: member_credentials.account_role must support the current student and staff roles.');
  }
  const [[reservationStatusColumn]] = await pool.query(
    `SELECT COLUMN_TYPE AS column_type
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'reservations'
       AND COLUMN_NAME = 'status'`
  );
  if (!reservationStatusColumn ||
      !reservationStatusColumn.column_type.includes("'waiting'") ||
      !reservationStatusColumn.column_type.includes("'ready'")) {
    throw new Error('Demo seed refused: reservations.status must support waiting and ready statuses.');
  }
  const hasNotifications = availableTables.has('notifications');

  // Hash each account separately so every credential gets a fresh bcrypt salt.
  const passwordHashes = new Map();
  for (const member of members) {
    passwordHashes.set(member.key, await bcrypt.hash(DEMO_PASSWORD, PASSWORD_SALT_ROUNDS));
  }

  const stats = await withTransaction(pool, async (connection) => {
    const runStats = emptyStats();
    const categoryIds = new Map();
    const authorIds = new Map();
    const bookIds = new Map();
    const memberIds = new Map();

    for (const category of categories) {
      currentStage = 'category seed';
      const id = await insertLookupRecord(
        connection,
        runStats,
        'categories',
        'SELECT id FROM categories WHERE name = ? LIMIT 1',
        [category.name],
        'INSERT INTO categories (name, description) VALUES (?, ?)',
        [category.name, category.description]
      );
      categoryIds.set(category.key, id);
    }

    for (const author of authors) {
      currentStage = 'author seed';
      const id = await insertLookupRecord(
        connection,
        runStats,
        'authors',
        'SELECT id FROM authors WHERE name = ? LIMIT 1',
        [author.name],
        'INSERT INTO authors (name, bio) VALUES (?, ?)',
        [author.name, author.bio]
      );
      authorIds.set(author.key, id);
    }

    for (const book of books) {
      currentStage = 'book seed';
      const [sameTitle] = await connection.query(
        'SELECT id FROM books WHERE title = ? LIMIT 1',
        [book.title]
      );
      if (sameTitle[0]) {
        runStats.books.skipped += 1;
        bookIds.set(book.key, sameTitle[0].id);
        continue;
      }

      const isbn = isbn13(book.serial);
      const [isbnOwner] = await connection.query(
        'SELECT id FROM books WHERE isbn = ? LIMIT 1',
        [isbn]
      );
      if (isbnOwner[0]) {
        runStats.books.skipped += 1;
        continue;
      }

      const [result] = await connection.query(
        `INSERT INTO books (isbn, title, description, publisher, published_year, category_id, total_copies)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [isbn, book.title, book.description, book.publisher, book.year, categoryIds.get(book.category), book.copies]
      );
      runStats.books.inserted += 1;
      bookIds.set(book.key, result.insertId);
    }

    for (const book of books) {
      currentStage = 'book-author links';
      const bookId = bookIds.get(book.key);
      if (!bookId) {
        runStats.book_authors.skipped += book.authors.length;
        continue;
      }
      for (const authorKey of book.authors) {
        const authorId = authorIds.get(authorKey);
        const [existing] = await connection.query(
          'SELECT book_id FROM book_authors WHERE book_id = ? AND author_id = ? LIMIT 1',
          [bookId, authorId]
        );
        if (existing.length) {
          runStats.book_authors.skipped += 1;
        } else {
          await connection.query(
            'INSERT INTO book_authors (book_id, author_id) VALUES (?, ?)',
            [bookId, authorId]
          );
          runStats.book_authors.inserted += 1;
        }
      }
    }

    for (const member of members) {
      currentStage = 'member and credential seed';
      const [conflicts] = await connection.query(
        `SELECT id, reg_no, full_name, email, member_type, is_active
         FROM members WHERE reg_no = ? OR email = ?`,
        [member.regNo, member.email]
      );
      const exact = conflicts.length === 1 &&
        conflicts[0].reg_no === member.regNo &&
        conflicts[0].full_name === member.name &&
        conflicts[0].member_type === member.role && Boolean(conflicts[0].is_active);

      let memberId;
      if (conflicts.length) {
        if (!exact) {
          runStats.members.skipped += 1;
          runStats.member_credentials.skipped += 1;
          continue;
        }
        memberId = conflicts[0].id;
        if (conflicts[0].email !== member.email) {
          const [emailOwner] = await connection.query(
            'SELECT id FROM members WHERE email = ? LIMIT 1',
            [member.email]
          );
          if (emailOwner.length && Number(emailOwner[0].id) !== Number(memberId)) {
            runStats.members.skipped += 1;
            runStats.member_credentials.skipped += 1;
            continue;
          }
          await connection.query('UPDATE members SET email = ? WHERE id = ?', [member.email, memberId]);
          runStats.members.updated += 1;
        } else {
          runStats.members.skipped += 1;
        }
      } else {
        const [result] = await connection.query(
          `INSERT INTO members (reg_no, full_name, email, phone, member_type, is_active)
           VALUES (?, ?, ?, NULL, ?, 1)`,
          [member.regNo, member.name, member.email, member.role]
        );
        memberId = result.insertId;
        runStats.members.inserted += 1;
      }
      memberIds.set(member.key, memberId);

      const [credentialRows] = await connection.query(
        'SELECT account_role FROM member_credentials WHERE member_id = ? LIMIT 1',
        [memberId]
      );
      if (credentialRows.length) {
        // Only the exact DEMO2 member identity above is managed by this script.
        await connection.query(
          `UPDATE member_credentials
           SET password_hash = ?, account_role = ?
           WHERE member_id = ?`,
          [passwordHashes.get(member.key), member.role, memberId]
        );
        runStats.member_credentials.updated += 1;
      } else {
        await connection.query(
          `INSERT INTO member_credentials (member_id, password_hash, account_role)
           VALUES (?, ?, ?)`,
          [memberId, passwordHashes.get(member.key), member.role]
        );
        runStats.member_credentials.inserted += 1;
      }
    }

    const member = (key) => memberIds.get(key);
    const book = (key) => bookIds.get(key);
    const loanScenarios = [
      { key: 'active-current', book: 'data-structures', member: 'student-002', due: 14, returned: null, borrowed: -1 },
      { key: 'returned-on-time', book: 'research-methods', member: 'student-003', due: -25, returned: -26, borrowed: -40 },
      { key: 'active-overdue', book: 'east-african-literature', member: 'student-004', due: -6, returned: null, borrowed: -20 },
      { key: 'returned-unpaid-fine', book: 'public-finance', member: 'student-005', due: -7, returned: -4, borrowed: -20, fineStatus: 'unpaid' },
      { key: 'returned-paid-fine', book: 'applied-statistics', member: 'student-006', due: -12, returned: -10, borrowed: -30, fineStatus: 'paid' },
      { key: 'active-ready-hold', book: 'digital-systems', member: 'student-007', due: 10, returned: null, borrowed: -2 },
    ];
    const loanIds = new Map();

    for (const scenario of loanScenarios) {
      currentStage = 'loan and fine seed';
      const bookId = book(scenario.book);
      const memberId = member(scenario.member);
      if (!bookId || !memberId) {
        runStats.loans.skipped += 1;
        if (scenario.fineStatus) runStats.fines.skipped += 1;
        continue;
      }

      const returnedAt = scenario.returned === null ? null : timestampOffset(scenario.returned);
      const statusClause = returnedAt === null ? 'returned_at IS NULL' : 'returned_at IS NOT NULL';
      const [existing] = await connection.query(
        `SELECT id, due_date, returned_at FROM loans
         WHERE book_id = ? AND member_id = ? AND ${statusClause}
         ORDER BY id ASC`,
        [bookId, memberId]
      );
      if (existing.length) {
        if (existing.length !== 1) {
          runStats.loans.skipped += 1;
          if (scenario.fineStatus) runStats.fines.skipped += 1;
          continue;
        }
        const row = existing[0];
        const [loanValidity] = await connection.query(
          `SELECT CASE
             WHEN ? IS NULL THEN
               CASE WHEN ? = 'active-current' THEN ? > UTC_DATE()
                    WHEN ? = 'active-overdue' THEN ? < UTC_DATE()
                    ELSE 1 END
             WHEN ? = 'returned-on-time' THEN DATE(?) <= ?
             WHEN ? IN ('returned-unpaid-fine', 'returned-paid-fine') THEN DATE(?) > ?
             ELSE 0
           END AS is_valid`,
          [row.returned_at, scenario.key, row.due_date, scenario.key, row.due_date,
            scenario.key, row.returned_at, row.due_date,
            scenario.key, row.returned_at, row.due_date]
        );
        if (!Number(loanValidity[0].is_valid)) {
          runStats.loans.skipped += 1;
          if (scenario.fineStatus) runStats.fines.skipped += 1;
          continue;
        }
        runStats.loans.skipped += 1;
        loanIds.set(scenario.key, row.id);
      } else {
        const [result] = await connection.query(
          `INSERT INTO loans (book_id, member_id, borrowed_at, due_date, returned_at, renewal_count)
           VALUES (?, ?, ?, ?, ?, 0)`,
          [bookId, memberId, timestampOffset(scenario.borrowed), dateOffset(scenario.due), returnedAt]
        );
        runStats.loans.inserted += 1;
        loanIds.set(scenario.key, result.insertId);
      }

      if (scenario.fineStatus) {
        const loanId = loanIds.get(scenario.key);
        const [[details]] = await connection.query(
          `SELECT GREATEST(DATEDIFF(DATE(returned_at), due_date), 0) AS overdue_days
           FROM loans WHERE id = ?`,
          [loanId]
        );
        const amount = Number(details.overdue_days) * 10;
        const [existingFine] = await connection.query(
          `SELECT id, amount, status, paid_at FROM fines
           WHERE loan_id = ? AND reason = 'overdue'`,
          [loanId]
        );
        if (amount <= 0 || existingFine.length > 1) {
          runStats.fines.skipped += 1;
        } else if (existingFine.length === 1) {
          const fine = existingFine[0];
          const matchingFine = Number(fine.amount) === amount &&
            fine.status === scenario.fineStatus &&
            (scenario.fineStatus === 'paid' ? Boolean(fine.paid_at) : !fine.paid_at);
          // Leave a pre-existing or conflicting fine untouched; never duplicate it.
          runStats.fines.skipped += 1;
          if (!matchingFine) process.stderr.write(`Existing overdue fine conflicts with ${DEMO_PREFIX} loan ${scenario.key}; left unchanged.\n`);
        } else {
          await connection.query(
            `INSERT INTO fines (loan_id, amount, reason, status, paid_at, mpesa_receipt)
             VALUES (?, ?, 'overdue', ?, ?, NULL)`,
            [loanId, amount, scenario.fineStatus, scenario.fineStatus === 'paid' ? timestampOffset(0) : null]
          );
          runStats.fines.inserted += 1;
        }
      }
    }

    const reservationScenarios = [
      { book: 'east-african-literature', member: 'student-003', status: 'waiting' },
      { book: 'digital-systems', member: 'student-008', status: 'ready' },
    ];
    for (const scenario of reservationScenarios) {
      currentStage = 'reservation seed';
      const bookId = book(scenario.book);
      const memberId = member(scenario.member);
      if (!bookId || !memberId) {
        runStats.reservations.skipped += 1;
        continue;
      }
      const [existing] = await connection.query(
        `SELECT id FROM reservations
         WHERE book_id = ? AND member_id = ?
           AND (status = 'waiting'
             OR (status = 'ready' AND expires_at > UTC_TIMESTAMP(3)))
         ORDER BY reserved_at ASC, id ASC LIMIT 1`,
        [bookId, memberId]
      );
      if (existing.length) {
        runStats.reservations.skipped += 1;
      } else if (scenario.status === 'ready') {
        const [[bookRow]] = await connection.query(
          'SELECT total_copies FROM books WHERE id = ? FOR UPDATE',
          [bookId]
        );
        const [activeLoans] = await connection.query(
          `SELECT id FROM loans WHERE book_id = ? AND returned_at IS NULL FOR UPDATE`,
          [bookId]
        );
        const [activeHolds] = await connection.query(
          `SELECT id FROM reservations WHERE book_id = ? AND status = 'ready'
             AND expires_at > UTC_TIMESTAMP(3) FOR UPDATE`,
          [bookId]
        );
        const availableCopies = Number(bookRow.total_copies) - activeLoans.length - activeHolds.length;
        if (availableCopies < 1) {
          runStats.reservations.skipped += 1;
          continue;
        }
        await connection.query(
          `INSERT INTO reservations (book_id, member_id, status, reserved_at, expires_at)
           VALUES (?, ?, 'ready', UTC_TIMESTAMP(3), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 48 HOUR))`,
          [bookId, memberId]
        );
        runStats.reservations.inserted += 1;
      } else {
        await connection.query(
          `INSERT INTO reservations (book_id, member_id, status, reserved_at, expires_at)
           VALUES (?, ?, 'waiting', UTC_TIMESTAMP(3), NULL)`,
          [bookId, memberId]
        );
        runStats.reservations.inserted += 1;
      }
    }

    // Notification delivery is out of scope. Pending rows could be consumed by
    // a deployment worker outside this repository, so no sample rows are added.
    runStats.notifications.skipped = 2;

    return runStats;
  }, 'Demo dataset seed');

  process.stdout.write(`Seed completed for ${environment.database.database} in ${environment.nodeEnv}.\n`);
  for (const [table, counts] of Object.entries(stats)) {
    if (table === 'notifications' && !hasNotifications) {
      process.stdout.write(`${table}: table not present; skipped.\n`);
    } else {
      process.stdout.write(`${table}: inserted ${counts.inserted}, updated ${counts.updated}, skipped ${counts.skipped}.\n`);
    }
  }
  process.stdout.write(`Demo password for all managed accounts: ${DEMO_PASSWORD} (local development only).\n`);
  process.stdout.write('Demo accounts:\n');
  for (const account of members) {
    process.stdout.write(`- ${account.regNo} (${account.email}) — ${account.role}\n`);
  }
}

seed()
  .catch((error) => {
    const safeMessage = error.message.startsWith('Demo seed refused:')
      ? error.message
      : `Demo seed failed during ${currentStage}${error.code ? ` (${error.code})` : ''}; the transaction was rolled back.`;
    process.stderr.write(`${safeMessage}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
