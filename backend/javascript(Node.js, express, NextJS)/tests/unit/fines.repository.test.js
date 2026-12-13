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