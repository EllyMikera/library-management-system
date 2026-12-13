jest.mock('../../src/config/database');
jest.mock('../../src/repositories/reservations.repository');
jest.mock('../../src/repositories/fines.repository');

const pool = require('../../src/config/database');
const reservations = require('../../src/repositories/reservations.repository');
const fines = require('../../src/repositories/fines.repository');
const repo = require('../../src/repositories/loans.repository');

describe('Loans repository transactional reservation integration', () => {
  let connection;

  beforeEach(() => {
    jest.clearAllMocks();

    connection = {
      beginTransaction: jest.fn().mockResolvedValue(),
      commit: jest.fn().mockResolvedValue(),
      rollback: jest.fn().mockResolvedValue(),
      release: jest.fn(),
      query: jest.fn(),
    };

    pool.getConnection.mockResolvedValue(connection);
    reservations.expireOverdueHoldsForBook.mockResolvedValue([]);
    reservations.fulfillReservation.mockResolvedValue(true);
  });

  test('rejects borrowing when the member is inactive', async () => {
    connection.query
      .mockResolvedValueOnce([[{ id: 3, total_copies: 2, title: 'Test' }]])
      .mockResolvedValueOnce([[{ id: 2, is_active: 0 }]]);

    await expect(repo.create({
      bookId: 3,
      memberId: 2,
      dueDate: '2026-12-27',
    })).rejects.toThrow('This member account is inactive');

    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalled();
  });

  test('allows the rightful member to borrow their ready-held copy', async () => {
    connection.query.mockImplementation(async (sql) => {
      if (sql.includes('SELECT id, total_copies, title')) {
        return [[{ id: 3, total_copies: 1, title: 'Test Book' }]];
      }
      if (sql.includes('SELECT id, is_active')) {
        return [[{ id: 2, is_active: 1 }]];
      }
      if (sql.includes('SELECT COUNT(*) AS total') && sql.includes('fines')) {
        return [[{ total: 0 }]];
      }
      if (sql.includes("status = 'ready'") && sql.includes('member_id = ?')) {
        return [[{ id: 7 }]];
      }
      if (sql.includes('FROM loans') && sql.includes('returned_at IS NULL')) {
        return [[{ total: 0 }]];
      }
      if (sql.includes('FROM reservations') && sql.includes("status = 'ready'")) {
        return [[{ total: 1 }]];
      }
      if (sql.startsWith('INSERT INTO loans')) {
        return [{ insertId: 10 }];
      }
      if (sql.includes('FROM loans l') && sql.includes('WHERE l.id = ?')) {
        return [[{ id: 10, book_id: 3, member_id: 2 }]];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    });

    reservations.fulfillReservation.mockResolvedValue(true);

    const result = await repo.create({
      bookId: 3,
      memberId: 2,
      dueDate: '2026-12-27',
    });

    expect(result.id).toBe(10);
    expect(reservations.expireOverdueHoldsForBook)
      .toHaveBeenCalledWith(3, connection);
    expect(reservations.fulfillReservation)
      .toHaveBeenCalledWith(3, 2, connection);
    expect(connection.commit).toHaveBeenCalled();
  });

  test('does not allow another member to take a ready-held copy', async () => {
    connection.query.mockImplementation(async (sql) => {
      if (sql.includes('SELECT id, total_copies, title')) {
        return [[{ id: 3, total_copies: 1, title: 'Test Book' }]];
      }
      if (sql.includes('SELECT id, is_active')) {
        return [[{ id: 99, is_active: 1 }]];
      }
      if (sql.includes('SELECT COUNT(*) AS total') && sql.includes('fines')) {
        return [[{ total: 0 }]];
      }
      if (sql.includes("status = 'ready'") && sql.includes('member_id = ?')) {
        return [[]];
      }
      if (sql.includes('FROM loans') && sql.includes('returned_at IS NULL')) {
        return [[{ total: 0 }]];
      }
      if (sql.includes('FROM reservations') && sql.includes("status = 'ready'")) {
        return [[{ total: 1 }]];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    });

    await expect(repo.create({
      bookId: 3,
      memberId: 99,
      dueDate: '2026-12-27',
    })).rejects.toThrow('No available copies of this book');

    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
  });

  test('promotes waiting reservations inside the return transaction', async () => {
    pool.query.mockResolvedValueOnce([[{ book_id: 3 }]]);

    connection.query.mockImplementation(async (sql) => {
      if (sql.includes('SELECT id FROM books')) return [[{ id: 3 }]];
      if (sql.includes('SELECT id, book_id, returned_at')) {
        return [[{ id: 5, book_id: 3, returned_at: null }]];
      }
      if (sql.startsWith('UPDATE loans SET returned_at')) return [{}];
      if (sql.includes('DATEDIFF(DATE(returned_at), due_date)')) {
        return [[{ due_date: '2026-12-20', returned_at: '2026-12-20 10:00:00', overdue_days: 0 }]];
      }
      if (sql.includes('FROM loans l') && sql.includes('WHERE l.id = ?')) {
        return [[{ id: 5, book_id: 3, returned_at: new Date() }]];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    });

    const result = await repo.returnLoan(5);

    expect(result.id).toBe(5);
    expect(reservations.expireOverdueHoldsForBook)
      .toHaveBeenCalledWith(3, connection);
    expect(fines.createForLoan).not.toHaveBeenCalled();
    expect(connection.commit).toHaveBeenCalled();
  });

  test.each([
    ['early', '2026-12-19 10:00:00', 0, 0],
    ['on time', '2026-12-20 10:00:00', 0, 0],
    ['three days overdue', '2026-12-23 10:00:00', 3, 30],
  ])('creates the policy fine for a return %s', async (_label, returnedAt, overdueDays, expectedAmount) => {
    pool.query.mockResolvedValueOnce([[{ book_id: 3 }]]);
    connection.query.mockImplementation(async (sql) => {
      if (sql.includes('SELECT id FROM books')) return [[{ id: 3 }]];
      if (sql.includes('SELECT id, book_id, returned_at')) {
        return [[{ id: 5, book_id: 3, returned_at: null }]];
      }
      if (sql.startsWith('UPDATE loans SET returned_at')) return [{}];
      if (sql.includes('DATEDIFF(DATE(returned_at), due_date)')) {
        return [[{ due_date: '2026-12-20', returned_at: returnedAt, overdue_days: overdueDays }]];
      }
      if (sql.includes('FROM loans l') && sql.includes('WHERE l.id = ?')) {
        return [[{ id: 5, book_id: 3, member_id: 2, returned_at: returnedAt }]];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    });

    await repo.returnLoan(5);

    const dateCalculation = connection.query.mock.calls.find(([sql]) =>
      sql.includes('DATEDIFF(DATE(returned_at), due_date)')
    );
    expect(dateCalculation[0]).toContain('GREATEST(DATEDIFF(DATE(returned_at), due_date), 0)');
    if (overdueDays > 0) {
      expect(fines.createForLoan).toHaveBeenCalledWith(connection, {
        loan_id: 5,
        amount: expectedAmount,
        reason: 'overdue',
      });
    } else {
      expect(fines.createForLoan).not.toHaveBeenCalled();
    }
    expect(connection.commit).toHaveBeenCalled();
  });

  test('rolls back the return when overdue fine creation fails', async () => {
    pool.query.mockResolvedValueOnce([[{ book_id: 3 }]]);
    connection.query.mockImplementation(async (sql) => {
      if (sql.includes('SELECT id FROM books')) return [[{ id: 3 }]];
      if (sql.includes('SELECT id, book_id, returned_at')) {
        return [[{ id: 5, book_id: 3, returned_at: null }]];
      }
      if (sql.startsWith('UPDATE loans SET returned_at')) return [{}];
      if (sql.includes('DATEDIFF(DATE(returned_at), due_date)')) {
        return [[{ due_date: '2026-12-20', returned_at: '2026-12-23 10:00:00', overdue_days: 3 }]];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    });
    fines.createForLoan.mockRejectedValue(new Error('Fine insert failed'));

    await expect(repo.returnLoan(5)).rejects.toThrow('Fine insert failed');
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(reservations.expireOverdueHoldsForBook).not.toHaveBeenCalled();
  });

  test('rolls back a return if reservation promotion fails', async () => {
    pool.query.mockResolvedValueOnce([[{ book_id: 3 }]]);

    connection.query.mockImplementation(async (sql) => {
      if (sql.includes('SELECT id FROM books')) return [[{ id: 3 }]];
      if (sql.includes('SELECT id, book_id, returned_at')) {
        return [[{ id: 5, book_id: 3, returned_at: null }]];
      }
      if (sql.startsWith('UPDATE loans SET returned_at')) return [{}];
      if (sql.includes('DATEDIFF(DATE(returned_at), due_date)')) {
        return [[{ due_date: '2026-12-20', returned_at: '2026-12-20 10:00:00', overdue_days: 0 }]];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    });

    reservations.expireOverdueHoldsForBook.mockRejectedValue(
      new Error('Promotion failed')
    );

    await expect(repo.returnLoan(5)).rejects.toThrow('Promotion failed');
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
  });
});
