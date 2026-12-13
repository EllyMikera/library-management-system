// Runs real InnoDB concurrency checks against the configured local test database.
// Skipped during the normal suite; enable with RUN_DB_TESTS=1.
(process.env.RUN_DB_TESTS === '1' ? describe : describe.skip)(
  'reservation concurrency against MySQL/MariaDB',
  () => {
    let pool;
    let reservations;
    let membersService;
    const fixture = { memberIds: [], bookIds: [], loanIds: [], reservationIds: [] };
    const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

    async function createMember(suffix) {
      const [result] = await pool.query(
        `INSERT INTO members (reg_no, full_name, email, member_type, is_active)
         VALUES (?, ?, ?, 'student', 1)`,
        [`RC${unique.slice(-12)}${fixture.memberIds.length}`, `Reservation concurrency ${suffix}`, `rc.${unique}.${suffix}@example.test`]
      );
      fixture.memberIds.push(result.insertId);
      return result.insertId;
    }

    async function createBook(suffix, copies = 1) {
      const [result] = await pool.query(
        'INSERT INTO books (title, total_copies) VALUES (?, ?)',
        [`Reservation concurrency ${unique}/${suffix}`, copies]
      );
      fixture.bookIds.push(result.insertId);
      return result.insertId;
    }

    async function createActiveLoan(bookId, memberId) {
      const [result] = await pool.query(
        'INSERT INTO loans (book_id, member_id, due_date) VALUES (?, ?, DATE_ADD(UTC_DATE(), INTERVAL 14 DAY))',
        [bookId, memberId]
      );
      fixture.loanIds.push(result.insertId);
      return result.insertId;
    }

    beforeAll(() => {
      pool = require('../../src/config/database');
      reservations = require('../../src/repositories/reservations.repository');
      membersService = require('../../src/services/members.service');
    });

    afterAll(async () => {
      if (!pool) return;
      if (fixture.reservationIds.length) {
        await pool.query('DELETE FROM reservations WHERE id IN (?)', [fixture.reservationIds]);
      }
      // Include every row for these uniquely created books and members in case
      // an assertion failed before an inserted ID was recorded.
      if (fixture.bookIds.length) await pool.query('DELETE FROM reservations WHERE book_id IN (?)', [fixture.bookIds]);
      if (fixture.loanIds.length) await pool.query('DELETE FROM fines WHERE loan_id IN (?)', [fixture.loanIds]);
      if (fixture.bookIds.length) await pool.query('DELETE FROM loans WHERE book_id IN (?)', [fixture.bookIds]);
      if (fixture.memberIds.length) await pool.query('DELETE FROM loans WHERE member_id IN (?)', [fixture.memberIds]);
      if (fixture.memberIds.length) await pool.query('DELETE FROM reservations WHERE member_id IN (?)', [fixture.memberIds]);
      if (fixture.memberIds.length) await pool.query('DELETE FROM members WHERE id IN (?)', [fixture.memberIds]);
      if (fixture.bookIds.length) await pool.query('DELETE FROM books WHERE id IN (?)', [fixture.bookIds]);
      await pool.end();
    });

    it('allows only one of two concurrent same-member reservations', async () => {
      const bookId = await createBook('duplicate');
      const memberId = await createMember('duplicate');
      await createActiveLoan(bookId, memberId);

      const outcomes = await Promise.allSettled([
        reservations.create({ bookId, memberId }),
        reservations.create({ bookId, memberId }),
      ]);
      for (const outcome of outcomes) {
        if (outcome.status === 'fulfilled') fixture.reservationIds.push(outcome.value.id);
      }

      expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
      const [[{ total }]] = await pool.query(
        `SELECT COUNT(*) AS total FROM reservations
         WHERE book_id = ? AND member_id = ? AND status IN ('waiting', 'ready')`,
        [bookId, memberId]
      );
      expect(Number(total)).toBe(1);
    });

    it('rechecks availability after waiting for the book allocation lock', async () => {
      const bookId = await createBook('availability');
      const memberId = await createMember('availability');
      const blocker = await pool.getConnection();
      await blocker.beginTransaction();
      try {
        await blocker.query('SELECT id FROM books WHERE id = ? FOR UPDATE', [bookId]);
        const creation = reservations.create({ bookId, memberId });
        await new Promise((resolve) => setTimeout(resolve, 75));
        await blocker.query(
          'INSERT INTO loans (book_id, member_id, due_date) VALUES (?, ?, DATE_ADD(UTC_DATE(), INTERVAL 14 DAY))',
          [bookId, memberId]
        );
        await blocker.commit();
        const created = await creation;
        fixture.reservationIds.push(created.id);
        expect(created).toMatchObject({ book_id: bookId, member_id: memberId, status: 'waiting' });
      } catch (error) {
        await blocker.rollback();
        throw error;
      } finally {
        blocker.release();
      }
    });

    it('rejects a fine committed after service prechecks but before the transaction eligibility check', async () => {
      const bookId = await createBook('fine-race');
      const memberId = await createMember('fine-race');
      const loanId = await createActiveLoan(bookId, memberId);
      const blocker = await pool.getConnection();
      await blocker.beginTransaction();
      const originalCreate = reservations.create;
      let creation;
      let creationOutcome;
      let enteredRepository;
      const repositoryEntered = new Promise((resolve) => { enteredRepository = resolve; });
      try {
        await blocker.query('SELECT id FROM books WHERE id = ? FOR UPDATE', [bookId]);
        reservations.create = (...args) => {
          enteredRepository();
          return originalCreate(...args);
        };
        const service = require('../../src/services/reservations.service');
        creation = service.createReservation({ id: memberId, role: 'student' }, { book_id: bookId });
        creationOutcome = creation.then(
          (value) => ({ value }),
          (error) => ({ error })
        );
        await repositoryEntered;
        await blocker.query(
          `INSERT INTO fines (loan_id, amount, reason, status)
           VALUES (?, 10, 'overdue', 'unpaid')`,
          [loanId]
        );
        await blocker.commit();
      } catch (error) {
        await blocker.rollback();
        throw error;
      } finally {
        reservations.create = originalCreate;
        blocker.release();
      }
      const outcome = await creationOutcome;
      expect(outcome.error).toMatchObject({
        statusCode: 403,
        message: 'Members with unpaid fines cannot place reservations',
      });
    });

    it('does not over-promote when scheduler transactions overlap', async () => {
      const bookId = await createBook('scheduler');
      const memberA = await createMember('scheduler-a');
      const memberB = await createMember('scheduler-b');
      const [expired] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at, expires_at)
         VALUES (?, ?, 'ready', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 3 DAY), DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 HOUR))`,
        [bookId, memberA]
      );
      const [waitingA] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at)
         VALUES (?, ?, 'waiting', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 2 DAY))`,
        [bookId, memberA]
      );
      const [waitingB] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at)
         VALUES (?, ?, 'waiting', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY))`,
        [bookId, memberB]
      );
      fixture.reservationIds.push(expired.insertId, waitingA.insertId, waitingB.insertId);

      await Promise.all([reservations.expireOverdueHolds(), reservations.expireOverdueHolds()]);

      const [ready] = await pool.query(
        `SELECT id FROM reservations WHERE book_id = ? AND status = 'ready'
         AND expires_at > UTC_TIMESTAMP(3) ORDER BY reserved_at ASC, id ASC`,
        [bookId]
      );
      expect(ready.map((row) => row.id)).toEqual([waitingA.insertId]);
    });

    it('skips inactive and unpaid-fine members and promotes the next eligible FIFO waiter', async () => {
      const bookId = await createBook('eligibility');
      const fineBookId = await createBook('eligibility-fine-loan');
      const expiredHolder = await createMember('eligibility-expired');
      const inactiveMember = await createMember('eligibility-inactive');
      const finedMember = await createMember('eligibility-fined');
      const eligibleMember = await createMember('eligibility-next');
      await pool.query('UPDATE members SET is_active = 0 WHERE id = ?', [inactiveMember]);
      const fineLoanId = await createActiveLoan(fineBookId, finedMember);
      await pool.query(
        `INSERT INTO fines (loan_id, amount, reason, status)
         VALUES (?, 10, 'overdue', 'unpaid')`,
        [fineLoanId]
      );
      const [expired] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at, expires_at)
         VALUES (?, ?, 'ready', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 4 DAY), DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 HOUR))`,
        [bookId, expiredHolder]
      );
      const [inactiveWaiting] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at)
         VALUES (?, ?, 'waiting', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 3 DAY))`,
        [bookId, inactiveMember]
      );
      const [finedWaiting] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at)
         VALUES (?, ?, 'waiting', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 2 DAY))`,
        [bookId, finedMember]
      );
      const [eligibleWaiting] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at)
         VALUES (?, ?, 'waiting', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY))`,
        [bookId, eligibleMember]
      );
      fixture.reservationIds.push(
        expired.insertId,
        inactiveWaiting.insertId,
        finedWaiting.insertId,
        eligibleWaiting.insertId
      );

      await reservations.expireOverdueHolds();

      const [rows] = await pool.query(
        'SELECT id, status FROM reservations WHERE id IN (?)',
        [[inactiveWaiting.insertId, finedWaiting.insertId, eligibleWaiting.insertId]]
      );
      const statusById = new Map(rows.map((row) => [row.id, row.status]));
      expect(statusById.get(inactiveWaiting.insertId)).toBe('waiting');
      expect(statusById.get(finedWaiting.insertId)).toBe('waiting');
      expect(statusById.get(eligibleWaiting.insertId)).toBe('ready');
    });

    it('promotes a waiting member after deactivation cancels a ready hold', async () => {
      const bookId = await createBook('deactivation-promotion');
      const heldMember = await createMember('deactivation-held');
      const waitingMember = await createMember('deactivation-waiting');
      const [readyHold] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at, expires_at)
         VALUES (?, ?, 'ready', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 DAY))`,
        [bookId, heldMember]
      );
      const [waiting] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at)
         VALUES (?, ?, 'waiting', UTC_TIMESTAMP(3))`,
        [bookId, waitingMember]
      );
      fixture.reservationIds.push(readyHold.insertId, waiting.insertId);

      await membersService.deactivateMember(heldMember);

      const [rows] = await pool.query(
        'SELECT id, status FROM reservations WHERE id IN (?) ORDER BY id',
        [[readyHold.insertId, waiting.insertId]]
      );
      expect(rows).toEqual([
        expect.objectContaining({ id: readyHold.insertId, status: 'cancelled' }),
        expect.objectContaining({ id: waiting.insertId, status: 'ready' }),
      ]);
      await expect(require('../../src/repositories/members.repository').findById(heldMember))
        .resolves.toMatchObject({ is_active: false });
    });

    it('keeps deactivation successful if immediate promotion fails and lets the scheduler retry', async () => {
      const bookId = await createBook('deactivation-promotion-retry');
      const heldMember = await createMember('deactivation-retry-held');
      const waitingMember = await createMember('deactivation-retry-waiting');
      const [readyHold] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at, expires_at)
         VALUES (?, ?, 'ready', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 DAY))`,
        [bookId, heldMember]
      );
      const [waiting] = await pool.query(
        `INSERT INTO reservations (book_id, member_id, status, reserved_at)
         VALUES (?, ?, 'waiting', UTC_TIMESTAMP(3))`,
        [bookId, waitingMember]
      );
      fixture.reservationIds.push(readyHold.insertId, waiting.insertId);

      const originalPromote = reservations.promoteWaitingForBook;
      reservations.promoteWaitingForBook = jest.fn().mockRejectedValue(new Error('simulated promotion failure'));
      try {
        await expect(membersService.deactivateMember(heldMember)).resolves.toMatchObject({ is_active: false });
      } finally {
        reservations.promoteWaitingForBook = originalPromote;
      }

      const [[waitingRow]] = await pool.query('SELECT status FROM reservations WHERE id = ?', [waiting.insertId]);
      expect(waitingRow.status).toBe('waiting');
      await reservations.expireOverdueHolds();
      const [[promotedRow]] = await pool.query('SELECT status FROM reservations WHERE id = ?', [waiting.insertId]);
      expect(promotedRow.status).toBe('ready');
    });
  }
);
