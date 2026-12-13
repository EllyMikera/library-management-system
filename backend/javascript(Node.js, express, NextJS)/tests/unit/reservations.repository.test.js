jest.mock('../../src/config/database');

const pool = require('../../src/config/database');
const repo = require('../../src/repositories/reservations.repository');

function makeConnection({ copies = 1, waiting = [], active = 0, held = 0 } = {}) {
  const queue = [...waiting];
  let currentHeld = held;

  const connection = {
    beginTransaction: jest.fn().mockResolvedValue(),
    commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(),
    release: jest.fn(),
    query: jest.fn(async (sql) => {
      if (sql.includes("SET status = 'expired'")) {
        return [{ affectedRows: 0 }];
      }

      if (sql.includes('SELECT total_copies FROM books')) {
        return [[{ total_copies: copies }]];
      }

      if (sql.includes('COUNT(*) AS active')) {
        return [[{ active }]];
      }

      if (sql.includes('COUNT(*) AS held')) {
        return [[{ held: currentHeld }]];
      }

      if (sql.includes('SELECT id, member_id FROM reservations')) {
        const next = queue.shift();
        return [next ? [next] : []];
      }

      if (sql.includes("SET status = 'ready'")) {
        currentHeld += 1;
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

  test('does not promote another member when a live ready hold already exists', async () => {
    const connection = {
      query: jest.fn()
        .mockResolvedValueOnce([{ affectedRows: 0 }])
        .mockResolvedValueOnce([[{ id: 30 }]]),
    };

    const result = await repo.promoteNextForBook(4, connection);

    expect(result).toBeNull();
    expect(connection.query).toHaveBeenCalledTimes(2);
    expect(connection.query.mock.calls[1][0]).toContain("status = 'ready'");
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
      if (sql.includes('COUNT(*) AS active')) {
        return [[{ active: 1 }]];
      }
      if (sql.includes('COUNT(*) AS held')) {
        return [[{ held: 0 }]];
      }
      throw new Error(`Unexpected SQL in expiry sweep test: ${sql}`);
    });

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

    pool.getConnection.mockResolvedValue(connection);

    await expect(repo.expireOverdueHolds()).rejects.toThrow('Database unavailable');

    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalled();
  });
});

