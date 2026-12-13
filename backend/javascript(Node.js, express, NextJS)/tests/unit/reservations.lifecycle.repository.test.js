jest.mock('../../src/config/database');

const pool = require('../../src/config/database');
const repository = require('../../src/repositories/reservations.repository');

function connectionWithQueries(query) {
  return {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
    query: jest.fn(query),
  };
}

describe('reservation lifecycle repository operations', () => {
  beforeEach(() => jest.clearAllMocks());

  test('creates reservations under book and member locks and rejects inactive members', async () => {
    const connection = connectionWithQueries(async (sql) => {
      if (sql.includes('SELECT id, total_copies FROM books')) return [[{ id: 4, total_copies: 1 }]];
      if (sql.includes('SELECT id, is_active FROM members')) return [[{ id: 7, is_active: 1 }]];
      if (sql.includes('FROM fines f')) return [[]];
      if (sql.includes('SELECT id FROM reservations') && sql.includes('member_id = ?')) return [[]];
      if (sql.includes('SELECT id FROM loans')) return [[{ id: 5 }]];
      if (sql.includes('SELECT id FROM reservations') && sql.includes("status = 'ready'")) return [[]];
      if (sql.includes('INSERT INTO reservations')) return [{ insertId: 12 }];
      if (sql.includes('WHERE r.id = ?')) {
        return [[{ id: 12, book_id: 4, member_id: 7, status: 'waiting', queue_position: 1 }]];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    pool.getConnection.mockResolvedValue(connection);

    await expect(repository.create({ bookId: 4, memberId: 7 })).resolves.toMatchObject({
      id: 12,
      book_id: 4,
      member_id: 7,
      status: 'waiting',
      queue_position: 1,
    });

    const sql = connection.query.mock.calls.map(([statement]) => statement);
    expect(sql[0]).toContain('SELECT id, total_copies FROM books');
    expect(sql[0]).toContain('FOR UPDATE');
    expect(sql[1]).toContain('SELECT id, is_active FROM members');
    expect(sql[1]).toContain('FOR UPDATE');
    expect(connection.commit).toHaveBeenCalled();

    connection.query.mockClear();
    connection.commit.mockClear();
    connection.rollback.mockClear();
    connection.query.mockImplementation(async (statement) => {
      if (statement.includes('SELECT id, total_copies FROM books')) return [[{ id: 4, total_copies: 1 }]];
      if (statement.includes('SELECT id, is_active FROM members')) return [[{ id: 7, is_active: 0 }]];
      throw new Error(`Unexpected SQL: ${statement}`);
    });

    await expect(repository.create({ bookId: 4, memberId: 7 })).rejects.toMatchObject({
      statusCode: 403,
      message: 'Inactive members cannot place reservations',
    });
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.query.mock.calls.some(([statement]) => statement.includes('INSERT INTO reservations'))).toBe(false);
  });

  test.each([
    ['unpaid fine', async (sql) => {
      if (sql.includes('SELECT id, total_copies FROM books')) return [[{ id: 4, total_copies: 1 }]];
      if (sql.includes('SELECT id, is_active FROM members')) return [[{ id: 7, is_active: 1 }]];
      if (sql.includes('FROM fines f')) return [[{ id: 9 }]];
      throw new Error(`Unexpected SQL: ${sql}`);
    }, 403, 'Members with unpaid fines cannot place reservations'],
    ['existing active reservation', async (sql) => {
      if (sql.includes('SELECT id, total_copies FROM books')) return [[{ id: 4, total_copies: 1 }]];
      if (sql.includes('SELECT id, is_active FROM members')) return [[{ id: 7, is_active: 1 }]];
      if (sql.includes('FROM fines f')) return [[]];
      if (sql.includes('SELECT id FROM reservations') && sql.includes('member_id = ?')) return [[{ id: 8 }]];
      throw new Error(`Unexpected SQL: ${sql}`);
    }, 409, 'You already have an active reservation for this book'],
    ['available copy', async (sql) => {
      if (sql.includes('SELECT id, total_copies FROM books')) return [[{ id: 4, total_copies: 1 }]];
      if (sql.includes('SELECT id, is_active FROM members')) return [[{ id: 7, is_active: 1 }]];
      if (sql.includes('FROM fines f')) return [[]];
      if (sql.includes('SELECT id FROM reservations') && sql.includes('member_id = ?')) return [[]];
      if (sql.includes('SELECT id FROM loans')) return [[]];
      if (sql.includes('SELECT id FROM reservations') && sql.includes("status = 'ready'")) return [[]];
      throw new Error(`Unexpected SQL: ${sql}`);
    }, 422, 'This book is available now, so it can be borrowed instead of reserved'],
  ])('rolls back when the transactional %s check fails', async (_label, query, statusCode, message) => {
    const connection = connectionWithQueries(query);
    pool.getConnection.mockResolvedValue(connection);

    await expect(repository.create({ bookId: 4, memberId: 7 })).rejects.toMatchObject({ statusCode, message });

    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO reservations'))).toBe(false);
  });

  test('rolls back insert if retrieving the created reservation fails', async () => {
    const connection = connectionWithQueries(async (sql) => {
      if (sql.includes('SELECT id, total_copies FROM books')) return [[{ id: 4, total_copies: 1 }]];
      if (sql.includes('SELECT id, is_active FROM members')) return [[{ id: 7, is_active: 1 }]];
      if (sql.includes('FROM fines f')) return [[]];
      if (sql.includes('SELECT id FROM reservations') && sql.includes('member_id = ?')) return [[]];
      if (sql.includes('SELECT id FROM loans')) return [[{ id: 5 }]];
      if (sql.includes('SELECT id FROM reservations') && sql.includes("status = 'ready'")) return [[]];
      if (sql.includes('INSERT INTO reservations')) return [{ insertId: 12 }];
      if (sql.includes('WHERE r.id = ?')) throw new Error('Row read failed');
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    pool.getConnection.mockResolvedValue(connection);

    await expect(repository.create({ bookId: 4, memberId: 7 })).rejects.toThrow('Row read failed');

    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalled();
  });

  test('cancels waiting and ready reservations without deleting history', async () => {
    const connection = {
      query: jest.fn()
        .mockResolvedValueOnce([[{ book_id: 4 }]])
        .mockResolvedValueOnce([{ affectedRows: 2 }]),
    };

    await expect(repository.cancelActiveForMember(7, connection)).resolves.toEqual({
      affectedRows: 2,
      releasedBookIds: [4],
    });

    expect(connection.query).toHaveBeenCalledWith(
      expect.stringContaining("status = 'ready'"),
      [7]
    );
    expect(connection.query.mock.calls[1]).toEqual([
      expect.stringContaining("status IN ('waiting', 'ready')"),
      [7]
    ]);
    expect(connection.query.mock.calls[1][0]).toContain("SET status = 'cancelled'");
    expect(connection.query.mock.calls[1][0]).not.toMatch(/DELETE/i);
  });
});
