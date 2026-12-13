jest.mock('../../src/config/database');

const pool = require('../../src/config/database');
const repo = require('../../src/repositories/reservations.repository');

function makeConnection({ copies = 1, waiting = [], active = 0, held = 0, unpaidMembers = [], inactiveMembers = [] } = {}) {
  const queue = [...waiting];
  let currentHeld = held;

  const connection = {
    beginTransaction: jest.fn().mockResolvedValue(),
    commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(),
    release: jest.fn(),
    query: jest.fn(async (sql, values = []) => {
      if (sql.includes("SET status = 'expired'")) {
        return [{ affectedRows: 0 }];
      }

      if (sql.includes('SELECT total_copies FROM books')) {
        return [[{ total_copies: copies }]];
      }

      if (sql.includes('SELECT id FROM loans') && sql.includes('returned_at IS NULL')) {
        return [Array.from({ length: active }, (_, index) => ({ id: index + 1 }))];
      }

      if (sql.includes('SELECT id FROM reservations') && sql.includes("status = 'ready'")) {
        return [Array.from({ length: currentHeld }, (_, index) => ({ id: index + 1 }))];
      }

      if (sql.includes('SELECT id, member_id FROM reservations')) {
        return [[...queue]];
      }

      if (sql.includes('SELECT is_active FROM members')) {
        return [inactiveMembers.includes(values[0]) ? [{ is_active: 0 }] : [{ is_active: 1 }]];
      }

      if (sql.includes('FROM fines f')) {
        return [unpaidMembers.includes(values[0]) ? [{ id: 900 }] : []];
      }

      if (sql.includes("SET status = 'ready'")) {
        currentHeld += 1;
        const index = queue.findIndex((item) => item.id === values[0]);
        if (index >= 0) queue.splice(index, 1);
        return [{ affectedRows: 1 }];
      }

      throw new Error(`Unexpected SQL in reservation repository test: ${sql}`);
    }),
  };

  return connection;
}

describe('reservations.repository ready holds', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pool.query.mockResolvedValue([[{ is_active: 1 }]]);
  });

  test('promotes waiting members with a 48-hour ready hold', async () => {
    const connection = makeConnection({
      copies: 1,
      waiting: [{ id: 11, member_id: 7 }],
    });

    const result = await repo.expireOverdueHoldsForBook(4, connection);

    expect(result).toEqual([
      { id: 11, member_id: 7, status: 'ready' },
    ]);

    const promotionQuery = connection.query.mock.calls.find(([sql]) =>
      sql.includes("SET status = 'ready'")
    );

    expect(promotionQuery[0]).toContain('INTERVAL 48 HOUR');
    expect(promotionQuery[1]).toEqual([11]);
  });

  test('expires overdue holds and promotes the next waiting member', async () => {
    const connection = makeConnection({
      copies: 1,
      waiting: [{ id: 12, member_id: 8 }],
    });

    const result = await repo.expireOverdueHoldsForBook(4, connection);

    expect(connection.query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'expired'"),
      [4]
    );
    expect(result).toEqual([
      { id: 12, member_id: 8, status: 'ready' },
    ]);
  });

  test('promotes multiple waiting members when multiple copies are free', async () => {
    const connection = makeConnection({
      copies: 3,
      waiting: [
        { id: 21, member_id: 2 },
        { id: 22, member_id: 3 },
        { id: 23, member_id: 4 },
        { id: 24, member_id: 5 },
      ],
    });

    const result = await repo.expireOverdueHoldsForBook(4, connection);

    expect(result).toHaveLength(3);
    expect(result.map((item) => item.id)).toEqual([21, 22, 23]);
  });

  test('skips inactive and fined members while preserving FIFO among eligible waiters', async () => {
    const connection = makeConnection({
      copies: 1,
      waiting: [
        { id: 25, member_id: 5 },
        { id: 26, member_id: 6 },
        { id: 27, member_id: 7 },
      ],
      unpaidMembers: [6],
      inactiveMembers: [5],
    });

    const result = await repo.expireOverdueHoldsForBook(4, connection);

    expect(result).toEqual([{ id: 27, member_id: 7, status: 'ready' }]);
    expect(connection.query.mock.calls.some(([sql, values]) =>
      sql.includes("SET status = 'ready'") && values[0] === 25
    )).toBe(false);
    expect(connection.query.mock.calls.some(([sql, values]) =>
      sql.includes("SET status = 'ready'") && values[0] === 26
    )).toBe(false);
    expect(connection.query.mock.calls.find(([sql]) => sql.includes("SET status = 'ready'"))[1]).toEqual([27]);
  });

  test('uses current locking reads for capacity counts under REPEATABLE-READ', async () => {
    const connection = makeConnection({
      copies: 2,
      waiting: [{ id: 31, member_id: 3 }],
      active: 1,
      held: 1,
    });

    const result = await repo.expireOverdueHoldsForBook(4, connection);

    expect(result).toEqual([]);
    const capacityReads = connection.query.mock.calls
      .filter(([sql]) => sql.includes('SELECT id FROM loans') ||
        (sql.includes('SELECT id FROM reservations') && sql.includes("status = 'ready'")));
    expect(capacityReads).toHaveLength(2);
    capacityReads.forEach(([sql]) => expect(sql).toContain('FOR UPDATE'));
    expect(connection.query.mock.calls.some(([sql]) => sql.includes("SET status = 'ready'"))).toBe(false);
  });

  test('fulfils only the rightful member ready hold', async () => {
    const connection = {
      query: jest.fn()
        .mockResolvedValueOnce([[{ id: 41 }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]),
    };

    await expect(repo.fulfillReservation(4, 7, connection)).resolves.toBe(true);

    expect(connection.query.mock.calls[0][1]).toEqual([4, 7]);
    expect(connection.query.mock.calls[1][1]).toEqual([41]);
    expect(connection.query.mock.calls[1][0]).toContain("status = 'fulfilled'");
  });

  test('returns false when the borrowing member has no ready hold', async () => {
    const connection = {
      query: jest.fn().mockResolvedValueOnce([[]]),
    };

    await expect(repo.fulfillReservation(4, 99, connection)).resolves.toBe(false);
    expect(connection.query).toHaveBeenCalledTimes(1);
  });

  test('background expiry sweep uses a transaction and releases its connection', async () => {
    const connection = makeConnection({ copies: 1 });
    connection.query = jest.fn(async (sql) => {
      if (sql.includes('SELECT DISTINCT book_id')) {
        return [[{ book_id: 4 }]];
      }
      if (sql.includes('SELECT id FROM books')) {
        return [[{ id: 4 }]];
      }
      if (sql.includes("SET status = 'expired'")) {
        return [{ affectedRows: 1 }];
      }
      if (sql.includes('SELECT total_copies FROM books')) {
        return [[{ total_copies: 1 }]];
      }
      if (sql.includes('SELECT id FROM loans') && sql.includes('returned_at IS NULL')) {
        return [[{ id: 1 }]];
      }
      if (sql.includes('SELECT id FROM reservations') && sql.includes("status = 'ready'")) {
        return [[]];
      }
      throw new Error(`Unexpected SQL in expiry sweep test: ${sql}`);
    });

    pool.query.mockResolvedValue([[{ book_id: 4 }]]);
    pool.getConnection.mockResolvedValue(connection);

    await expect(repo.expireOverdueHolds()).resolves.toBe(1);

    expect(connection.beginTransaction).toHaveBeenCalled();
    expect(connection.commit).toHaveBeenCalled();
    expect(connection.rollback).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalled();
  });

  test('rolls back and releases the connection when the background sweep fails', async () => {
    const connection = {
      beginTransaction: jest.fn().mockResolvedValue(),
      commit: jest.fn().mockResolvedValue(),
      rollback: jest.fn().mockResolvedValue(),
      release: jest.fn(),
      query: jest.fn().mockRejectedValue(new Error('Database unavailable')),
    };

    pool.query.mockResolvedValue([[{ book_id: 4 }]]);
    pool.getConnection.mockResolvedValue(connection);
    connection.query.mockRejectedValue(new Error('Database unavailable'));

    await expect(repo.expireOverdueHolds()).rejects.toThrow('Database unavailable');

    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalled();
  });
});

