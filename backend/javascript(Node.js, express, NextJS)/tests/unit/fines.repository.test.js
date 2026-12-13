jest.mock('../../src/config/database');

const pool = require('../../src/config/database');
const repository = require('../../src/repositories/fines.repository');

describe('Fines repository - createForLoan', () => {
  let connection;

  beforeEach(() => {
    jest.clearAllMocks();

    connection = {
      query: jest.fn(),
    };
  });

  test('does not create a duplicate fine', async () => {
    connection.query.mockResolvedValueOnce([
      [{ id: 10 }],
    ]);

    const result = await repository.createForLoan(connection, {
      loan_id: 5,
      amount: 30,
      reason: 'overdue',
    });

    expect(result).toBeNull();
    expect(connection.query).toHaveBeenCalledTimes(1);
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('creates a fine when no duplicate exists', async () => {
    connection.query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([{ insertId: 20 }])
      .mockResolvedValueOnce([[
        {
          id: 20,
          loan_id: 5,
          amount: 30,
          reason: 'overdue',
          status: 'unpaid',
        },
      ]]);

    const result = await repository.createForLoan(connection, {
      loan_id: 5,
      amount: 30,
      reason: 'overdue',
    });

    expect(result.id).toBe(20);
    expect(result.amount).toBe(30);
    expect(result.reason).toBe('overdue');
    expect(connection.query).toHaveBeenCalledTimes(3);
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe('Fines repository - payment settlement (X-02)', () => {
  let connection;

  beforeEach(() => {
    jest.clearAllMocks();
    connection = { query: jest.fn().mockResolvedValue([{ affectedRows: 1 }]) };
  });

  test('markPaid updates the fine status and receipt inside the caller transaction', async () => {
    await repository.markPaid(connection, 20, 'QJK1ABC234');

    expect(connection.query).toHaveBeenCalledTimes(1);
    const [sql, values] = connection.query.mock.calls[0];
    expect(sql).toContain("SET status = 'paid'");
    expect(sql).toContain('mpesa_receipt');
    expect(values).toEqual(['QJK1ABC234', 20]);
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('markPaid tolerates a missing receipt', async () => {
    await repository.markPaid(connection, 20, null);

    expect(connection.query.mock.calls[0][1]).toEqual([null, 20]);
  });

  test('setReceipt only fills a missing receipt on a paid fine', async () => {
    await repository.setReceipt(connection, 20, 'QJK1ABC234');

    expect(connection.query).toHaveBeenCalledTimes(1);
    const [sql, values] = connection.query.mock.calls[0];
    expect(sql).toContain("status = 'paid'");
    expect(sql).toContain('mpesa_receipt IS NULL');
    expect(values).toEqual(['QJK1ABC234', 20]);
    expect(pool.query).not.toHaveBeenCalled();
  });
});